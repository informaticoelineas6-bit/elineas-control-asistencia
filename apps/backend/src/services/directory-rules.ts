import { phoneSchema } from "@elineas/validations";
import type {
	DirectoryDepartment,
	DirectoryMembership,
	DirectoryPerson,
	DirectorySnapshot,
} from "#/lib/directory.ts";

/**
 * Reglas de la sincronización con el directorio central, **puras**: reciben la
 * foto del IS y el estado local y devuelven un plan. No tocan la base ni la red, y
 * por eso se prueban exhaustivamente sin ninguna de las dos (ver
 * `directory-rules.test.ts`). Aplicar el plan es cosa de `directory-sync.ts`.
 *
 * El IS manda: nombre, contacto, estado laboral, departamento y jefaturas salen de
 * allí y se sobrescriben aquí. Lo que es de este sistema (pausa de un departamento,
 * grupos de descanso, horarios, sueldos…) no se toca.
 */

export type LocalDepartment = {
	id: string;
	name: string;
	identityDepartmentId: string | null;
	parentId: string | null;
	sourceDeletedAt: Date | null;
};

export type LocalProfile = {
	id: string;
	identityUserId: string;
	email: string;
	fullName: string;
	phone: string | null;
	departmentId: string | null;
	isActive: boolean;
	deactivationSource: string | null;
	employmentStatus: string | null;
	syncIssue: string | null;
};

export type LocalState = {
	departments: LocalDepartment[];
	profiles: LocalProfile[];
};

/** Motivos por los que una persona no puede operar según el IS. */
export type SyncIssue =
	| "sin_departamento"
	| "principal_ambiguo"
	| "departamento_no_disponible";

export type DepartmentConflict = {
	identityId: string;
	name: string;
	reason: "nombre_en_uso";
};

export type DepartmentsPlan = {
	create: { identityId: string; name: string }[];
	/** Departamento local sin vínculo que coincide por nombre con uno del IS. */
	link: { localId: string; identityId: string; name: string }[];
	rename: { localId: string; from: string; to: string }[];
	restore: { localId: string; name: string }[];
	markDeleted: { localId: string; name: string }[];
	conflicts: DepartmentConflict[];
	/** Locales sin vínculo ni coincidencia: se dejan como están. */
	localOnly: { localId: string; name: string }[];
	/** Padre deseado de cada departamento vivo (ids del IS). */
	parents: Map<string, string | null>;
};

export type ProfilePlan = {
	identityUserId: string;
	action: "create" | "update";
	localId: string | null;
	desired: {
		email: string | null;
		fullName: string;
		phone: string | null;
		employmentStatus: string;
		/** Id del IS del departamento principal elegido. */
		departmentIdentityId: string | null;
		syncIssue: SyncIssue | null;
		active: boolean;
	};
	memberships: DirectoryMembership[];
	/** Campos que cambian, para el informe y la bitácora. */
	changes: string[];
	activation: "deactivate" | "reactivate" | null;
};

export type SyncPlan = {
	departments: DepartmentsPlan;
	profiles: ProfilePlan[];
	skipped: {
		sinCuenta: number;
		sinFicha: number;
		bajaSinPerfil: number;
	};
	/** Teléfonos del IS con formato que este sistema no acepta (quedan nulos). */
	invalidPhones: number;
	/** Bajas manuales que el IS da por activas: se respetan, no se reactivan. */
	manualInactiveKept: number;
	/** Perfiles locales cuya cuenta ya no aparece en el IS. No se tocan. */
	notInDirectory: number;
};

const norm = (name: string) => name.trim().toLowerCase();

/** Departamentos: crear, vincular, renombrar, restaurar, marcar como ausentes. */
export function planDepartments(
	departments: readonly DirectoryDepartment[],
	local: readonly LocalDepartment[],
): DepartmentsPlan {
	const plan: DepartmentsPlan = {
		create: [],
		link: [],
		rename: [],
		restore: [],
		markDeleted: [],
		conflicts: [],
		localOnly: [],
		parents: new Map(),
	};

	const live = departments.filter((d) => d.active);
	const liveIds = new Set(live.map((d) => d.id));
	const byIdentity = new Map(
		local
			.filter((d) => d.identityDepartmentId)
			.map((d) => [d.identityDepartmentId, d]),
	);

	// Nombres ya ocupados por departamentos locales, para detectar choques.
	// Un departamento que cambia de nombre libera el suyo antiguo.
	const taken = new Map<string, string>();
	for (const d of local) taken.set(norm(d.name), d.id);

	const unlinkedByName = new Map(
		local
			.filter((d) => !d.identityDepartmentId)
			.map((d) => [norm(d.name), d] as const),
	);

	const sorted = [...live].sort((a, b) => a.name.localeCompare(b.name));
	for (const dept of sorted) {
		const existing = byIdentity.get(dept.id);

		if (existing) {
			if (existing.sourceDeletedAt) {
				plan.restore.push({ localId: existing.id, name: dept.name });
			}
			if (existing.name !== dept.name) {
				const owner = taken.get(norm(dept.name));
				if (owner && owner !== existing.id) {
					plan.conflicts.push({
						identityId: dept.id,
						name: dept.name,
						reason: "nombre_en_uso",
					});
					plan.parents.set(dept.id, dept.parentId);
					continue;
				}
				taken.delete(norm(existing.name));
				taken.set(norm(dept.name), existing.id);
				plan.rename.push({
					localId: existing.id,
					from: existing.name,
					to: dept.name,
				});
			}
			plan.parents.set(dept.id, dept.parentId);
			continue;
		}

		const sameName = unlinkedByName.get(norm(dept.name));
		if (sameName) {
			unlinkedByName.delete(norm(dept.name));
			plan.link.push({
				localId: sameName.id,
				identityId: dept.id,
				name: dept.name,
			});
			if (sameName.name !== dept.name) {
				plan.rename.push({
					localId: sameName.id,
					from: sameName.name,
					to: dept.name,
				});
			}
			plan.parents.set(dept.id, dept.parentId);
			continue;
		}

		const owner = taken.get(norm(dept.name));
		if (owner) {
			// Lo ocupa un departamento local ya vinculado a OTRO del IS.
			plan.conflicts.push({
				identityId: dept.id,
				name: dept.name,
				reason: "nombre_en_uso",
			});
			continue;
		}

		taken.set(norm(dept.name), `new:${dept.id}`);
		plan.create.push({ identityId: dept.id, name: dept.name });
		plan.parents.set(dept.id, dept.parentId);
	}

	for (const d of local) {
		if (d.identityDepartmentId) {
			if (!liveIds.has(d.identityDepartmentId) && !d.sourceDeletedAt) {
				plan.markDeleted.push({ localId: d.id, name: d.name });
			}
		}
	}
	for (const d of unlinkedByName.values()) {
		plan.localOnly.push({ localId: d.id, name: d.name });
	}

	// Un padre que no sobrevive (conflicto, inactivo) deja al hijo en la raíz.
	for (const [id, parent] of plan.parents) {
		if (parent && !plan.parents.has(parent)) plan.parents.set(id, null);
	}
	return plan;
}

/**
 * Cierre de la jerarquía: para cada departamento, todos sus ancestros con la
 * distancia, incluida la fila `(d, d, 0)`. Tolera ciclos (los corta) porque el IS
 * los impide pero esta copia no debe colgarse si algún día aparece uno.
 */
export function buildClosure(
	parentOf: ReadonlyMap<string, string | null>,
): { ancestorId: string; descendantId: string; depth: number }[] {
	const rows: { ancestorId: string; descendantId: string; depth: number }[] =
		[];
	for (const id of parentOf.keys()) {
		const visited = new Set<string>();
		let current: string | null | undefined = id;
		let depth = 0;
		while (current && !visited.has(current)) {
			visited.add(current);
			rows.push({ ancestorId: current, descendantId: id, depth });
			current = parentOf.get(current);
			depth++;
		}
	}
	return rows;
}

/**
 * Departamento principal de una persona (decisión del diseño):
 *
 * - ninguno → `sin_departamento`;
 * - uno → ese;
 * - varios → el de ranura `primary`; si no hay exactamente uno, `principal_ambiguo`.
 *
 * Que ese departamento exista aquí (no esté en conflicto ni inactivo) se comprueba
 * después: `departamento_no_disponible`.
 */
export function choosePrimary(
	memberships: readonly DirectoryMembership[],
	available: ReadonlySet<string>,
): { departmentIdentityId: string | null; issue: SyncIssue | null } {
	if (memberships.length === 0) {
		return { departmentIdentityId: null, issue: "sin_departamento" };
	}

	let chosen: DirectoryMembership | undefined;
	if (memberships.length === 1) {
		chosen = memberships[0];
	} else {
		const primaries = memberships.filter((m) => m.slot === "primary");
		if (primaries.length !== 1) {
			return { departmentIdentityId: null, issue: "principal_ambiguo" };
		}
		chosen = primaries[0];
	}

	if (!chosen || !available.has(chosen.departmentId)) {
		return { departmentIdentityId: null, issue: "departamento_no_disponible" };
	}
	return { departmentIdentityId: chosen.departmentId, issue: null };
}

/** Teléfono tal como lo acepta este sistema, o `null` si el IS lo trae inválido. */
function cleanPhone(phone: string | null): {
	value: string | null;
	invalid: boolean;
} {
	if (!phone) return { value: null, invalid: false };
	return phoneSchema.safeParse(phone).success
		? { value: phone, invalid: false }
		: { value: null, invalid: true };
}

/** El plan completo. */
export function planSync(
	snapshot: DirectorySnapshot,
	local: LocalState,
): SyncPlan {
	const departments = planDepartments(snapshot.departments, local.departments);

	const conflicted = new Set(departments.conflicts.map((c) => c.identityId));
	const available = new Set(
		snapshot.departments
			.filter((d) => d.active && !conflicted.has(d.id))
			.map((d) => d.id),
	);

	// Departamento local → su id en el IS, para comparar sin conocer ids nuevos.
	const identityOfLocal = new Map<string, string | null>();
	for (const d of local.departments)
		identityOfLocal.set(d.id, d.identityDepartmentId);
	for (const l of departments.link)
		identityOfLocal.set(l.localId, l.identityId);

	const profileByUser = new Map(
		local.profiles.map((p) => [p.identityUserId, p]),
	);

	const plan: SyncPlan = {
		departments,
		profiles: [],
		skipped: { sinCuenta: 0, sinFicha: 0, bajaSinPerfil: 0 },
		invalidPhones: 0,
		manualInactiveKept: 0,
		notInDirectory: 0,
	};

	const knownUsers = new Set<string>();
	for (const person of snapshot.people) {
		if (person.userId) knownUsers.add(person.userId);
		const result = planPerson(
			person,
			profileByUser,
			identityOfLocal,
			available,
		);
		if (result === "sinCuenta") plan.skipped.sinCuenta++;
		else if (result === "sinFicha") plan.skipped.sinFicha++;
		else if (result === "bajaSinPerfil") plan.skipped.bajaSinPerfil++;
		else if (result) {
			if (result.invalidPhone) plan.invalidPhones++;
			if (result.manualInactiveKept) plan.manualInactiveKept++;
			if (result.plan) plan.profiles.push(result.plan);
		}
	}

	plan.notInDirectory = local.profiles.filter(
		(p) => !knownUsers.has(p.identityUserId),
	).length;

	return plan;
}

function planPerson(
	person: DirectoryPerson,
	profileByUser: ReadonlyMap<string, LocalProfile>,
	identityOfLocal: ReadonlyMap<string, string | null>,
	available: ReadonlySet<string>,
):
	| "sinCuenta"
	| "sinFicha"
	| "bajaSinPerfil"
	| {
			plan: ProfilePlan | null;
			invalidPhone: boolean;
			manualInactiveKept: boolean;
	  } {
	if (!person.userId) return "sinCuenta";
	// Una cuenta sin ficha de empleado no tiene departamentos que leer: se crea su
	// perfil en el primer ingreso, como siempre, y la sincronización no la toca.
	if (!person.hasEmployeeRecord) return "sinFicha";

	const current = profileByUser.get(person.userId);
	const wantsActive = person.status !== "terminated" && person.active;

	// Una baja de alguien que nunca tuvo perfil aquí no merece perfil.
	if (!current && !wantsActive) return "bajaSinPerfil";

	const phone = cleanPhone(person.phone);
	const { departmentIdentityId, issue } = choosePrimary(
		person.memberships,
		available,
	);

	const desired: ProfilePlan["desired"] = {
		email: person.email,
		fullName: person.fullName,
		phone: phone.value,
		employmentStatus: person.status,
		departmentIdentityId,
		syncIssue: issue,
		active: wantsActive,
	};

	if (!current) {
		return {
			invalidPhone: phone.invalid,
			manualInactiveKept: false,
			plan: {
				identityUserId: person.userId,
				action: "create",
				localId: null,
				desired,
				memberships: [...person.memberships],
				changes: ["creado"],
				activation: null,
			},
		};
	}

	const changes: string[] = [];
	if (desired.email && desired.email !== current.email) changes.push("email");
	if (desired.fullName && desired.fullName !== current.fullName)
		changes.push("nombre");
	if (desired.phone !== current.phone) changes.push("teléfono");
	if (desired.employmentStatus !== current.employmentStatus)
		changes.push("estado laboral");
	if (desired.syncIssue !== current.syncIssue) changes.push("incidencia");
	const currentDeptIdentity = current.departmentId
		? (identityOfLocal.get(current.departmentId) ?? null)
		: null;
	if (departmentIdentityId !== currentDeptIdentity)
		changes.push("departamento");

	let activation: ProfilePlan["activation"] = null;
	let manualInactiveKept = false;
	if (current.isActive && !wantsActive) {
		activation = "deactivate";
		changes.push("baja");
	} else if (!current.isActive && wantsActive) {
		if (current.deactivationSource === "sync") {
			activation = "reactivate";
			changes.push("reactivación");
		} else {
			manualInactiveKept = true;
		}
	}

	// Las jefaturas se reconstruyen siempre; cambiarlas no cuenta como cambio de
	// perfil, pero un plan sin cambios igualmente necesita llegar a `apply` para
	// refrescar `profile_departments`.
	return {
		invalidPhone: phone.invalid,
		manualInactiveKept,
		plan: {
			identityUserId: person.userId,
			action: "update",
			localId: current.id,
			desired,
			memberships: [...person.memberships],
			changes,
			activation,
		},
	};
}

/** Resumen numérico del plan, para el informe y el registro de la corrida. */
export function summarizePlan(plan: SyncPlan) {
	const d = plan.departments;
	return {
		departamentos: {
			crear: d.create.length,
			vincular: d.link.length,
			renombrar: d.rename.length,
			restaurar: d.restore.length,
			ausentesEnIS: d.markDeleted.length,
			conflictos: d.conflicts.length,
			soloLocales: d.localOnly.length,
		},
		perfiles: {
			crear: plan.profiles.filter((p) => p.action === "create").length,
			conCambios: plan.profiles.filter(
				(p) => p.action === "update" && p.changes.length > 0,
			).length,
			bajas: plan.profiles.filter((p) => p.activation === "deactivate").length,
			reactivaciones: plan.profiles.filter((p) => p.activation === "reactivate")
				.length,
			sinDepartamento: plan.profiles.filter((p) => p.desired.syncIssue !== null)
				.length,
			conPrincipalAmbiguo: plan.profiles.filter(
				(p) => p.desired.syncIssue === "principal_ambiguo",
			).length,
		},
		omitidos: plan.skipped,
		telefonosInvalidos: plan.invalidPhones,
		bajasManualesRespetadas: plan.manualInactiveKept,
		perfilesFueraDelDirectorio: plan.notInDirectory,
	};
}

export type PlanSummary = ReturnType<typeof summarizePlan>;
