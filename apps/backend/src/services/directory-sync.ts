import type { DirectoryStatus } from "@elineas/validations";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "#/db";
import {
	departmentClosure,
	departments,
	directorySyncRuns,
	profileDepartments,
	profiles,
} from "#/db/schema";
import { config } from "#/lib/config";
import { type DirectorySource, IdentityDirectory } from "#/lib/directory.ts";
import { isDirectoryAuthoritative } from "#/lib/directory-authority.ts";
import { audit, type Database } from "#/services/audit.ts";
import {
	buildClosure,
	type LocalState,
	type PlanSummary,
	planSync,
	type SyncPlan,
	summarizePlan,
} from "#/services/directory-rules.ts";

/**
 * Sincronización con el directorio central (Identity Server).
 *
 * `directory-rules.ts` decide **qué** hay que hacer; esto lo carga, lo aplica en
 * **una sola transacción** y deja constancia. Dos modos:
 *
 * - `dry_run` (el de por defecto en la línea de órdenes): calcula y devuelve el plan
 *   sin escribir nada salvo el propio registro de la corrida. Es el informe que hay
 *   que leer antes de activar la escritura.
 * - `commit`: aplica el plan. Repetible: un plan sin cambios no escribe nada.
 *
 * Los cambios los hace «el sistema» (actor nulo), igual que la regla RN-03.6: no hay
 * una persona detrás, hay una copia poniéndose al día.
 */

export type SyncMode = "dry_run" | "commit";

export type SyncResult = {
	runId: string;
	mode: SyncMode;
	summary: PlanSummary;
	plan: SyncPlan;
};

/** Clave del cerrojo que impide dos sincronizaciones a la vez. */
const LOCK_KEY = "directory_sync";

const DEACTIVATION_REASON = "Baja en el sistema central.";

async function loadLocalState(database: Database): Promise<LocalState> {
	const [deptRows, profileRows] = await Promise.all([
		database
			.select({
				id: departments.id,
				name: departments.name,
				identityDepartmentId: departments.identityDepartmentId,
				parentId: departments.parentId,
				sourceDeletedAt: departments.sourceDeletedAt,
			})
			.from(departments),
		database
			.select({
				id: profiles.id,
				identityUserId: profiles.identityUserId,
				email: profiles.email,
				fullName: profiles.fullName,
				phone: profiles.phone,
				departmentId: profiles.departmentId,
				isActive: profiles.isActive,
				deactivationSource: profiles.deactivationSource,
				employmentStatus: profiles.employmentStatus,
				syncIssue: profiles.syncIssue,
			})
			.from(profiles),
	]);
	return { departments: deptRows, profiles: profileRows };
}

export async function runDirectorySync(
	source: DirectorySource,
	mode: SyncMode,
): Promise<SyncResult> {
	const [run] = await db
		.insert(directorySyncRuns)
		.values({ mode })
		.returning({ id: directorySyncRuns.id });
	if (!run) throw new Error("No se pudo registrar la corrida.");

	try {
		// La red va **fuera** de la transacción: no se sostiene una conexión de la base
		// mientras se espera a otro sistema.
		const snapshot = await source.fetchSnapshot();

		const result = await db.transaction(async (tx) => {
			if (mode === "commit") {
				const [{ locked } = { locked: false }] = (
					await tx.execute(
						sql`select pg_try_advisory_xact_lock(hashtext(${LOCK_KEY})) as locked`,
					)
				).rows as { locked: boolean }[];
				if (!locked) {
					throw new Error("Ya hay una sincronización en curso.");
				}
			}

			const local = await loadLocalState(tx);
			const plan = planSync(snapshot, local);
			const summary = summarizePlan(plan);
			if (mode === "commit") await applyPlan(tx, plan, local, summary);
			return { plan, summary };
		});

		await db
			.update(directorySyncRuns)
			.set({
				status: "completed",
				summary: result.summary,
				finishedAt: new Date(),
			})
			.where(eq(directorySyncRuns.id, run.id));

		return { runId: run.id, mode, ...result };
	} catch (error) {
		await db
			.update(directorySyncRuns)
			.set({
				status: "failed",
				errorMessage: error instanceof Error ? error.message : String(error),
				finishedAt: new Date(),
			})
			.where(eq(directorySyncRuns.id, run.id));
		throw error;
	}
}

export async function applyPlan(
	tx: Database,
	plan: SyncPlan,
	local: LocalState,
	summary: PlanSummary,
): Promise<void> {
	const now = new Date();
	const d = plan.departments;

	// ── Departamentos ────────────────────────────────────────────────────────
	// Id del IS → id local, con lo que ya había y lo que se crea ahora.
	const localOf = new Map<string, string>();
	for (const dept of local.departments) {
		if (dept.identityDepartmentId)
			localOf.set(dept.identityDepartmentId, dept.id);
	}

	for (const link of d.link) {
		await tx
			.update(departments)
			.set({ identityDepartmentId: link.identityId, updatedAt: now })
			.where(eq(departments.id, link.localId));
		localOf.set(link.identityId, link.localId);
	}

	for (const create of d.create) {
		const [row] = await tx
			.insert(departments)
			.values({ name: create.name, identityDepartmentId: create.identityId })
			.returning({ id: departments.id });
		if (!row)
			throw new Error(`No se pudo crear el departamento ${create.name}.`);
		localOf.set(create.identityId, row.id);
		await audit(tx, {
			actorId: null,
			action: "department.created",
			tableName: "departments",
			recordId: row.id,
			newData: { name: create.name },
			metadata: {
				source: "directory",
				identityDepartmentId: create.identityId,
			},
		});
	}

	for (const rename of d.rename) {
		await tx
			.update(departments)
			.set({ name: rename.to, updatedAt: now })
			.where(eq(departments.id, rename.localId));
		await audit(tx, {
			actorId: null,
			action: "department.renamed",
			tableName: "departments",
			recordId: rename.localId,
			oldData: { name: rename.from },
			newData: { name: rename.to },
			metadata: { source: "directory" },
		});
	}

	for (const restore of d.restore) {
		await tx
			.update(departments)
			.set({ sourceDeletedAt: null, updatedAt: now })
			.where(eq(departments.id, restore.localId));
	}
	for (const gone of d.markDeleted) {
		await tx
			.update(departments)
			.set({ sourceDeletedAt: now, updatedAt: now })
			.where(eq(departments.id, gone.localId));
	}

	// Jerarquía y cierre, ya con ids locales.
	const parentOfLocal = new Map<string, string | null>();
	for (const [identityId, parentIdentityId] of d.parents) {
		const id = localOf.get(identityId);
		if (!id) continue;
		const parentId = parentIdentityId
			? (localOf.get(parentIdentityId) ?? null)
			: null;
		parentOfLocal.set(id, parentId);
		await tx
			.update(departments)
			.set({ parentId, syncedAt: now })
			.where(eq(departments.id, id));
	}

	await tx.delete(departmentClosure);
	const closure = buildClosure(parentOfLocal);
	if (closure.length > 0) await tx.insert(departmentClosure).values(closure);

	// ── Personas ─────────────────────────────────────────────────────────────
	const currentDept = new Map(
		local.profiles.map((p) => [p.id, p.departmentId]),
	);
	const touched: string[] = [];

	for (const item of plan.profiles) {
		const departmentId = item.desired.departmentIdentityId
			? (localOf.get(item.desired.departmentIdentityId) ?? null)
			: null;

		let profileId = item.localId;

		if (item.action === "create") {
			if (!item.desired.email) continue;
			const [row] = await tx
				.insert(profiles)
				.values({
					identityUserId: item.identityUserId,
					email: item.desired.email,
					fullName: item.desired.fullName,
					phone: item.desired.phone,
					departmentId,
					employmentStatus: item.desired.employmentStatus,
					syncIssue: item.desired.syncIssue,
					syncedAt: now,
				})
				.returning({ id: profiles.id });
			if (!row) throw new Error("No se pudo crear un perfil.");
			profileId = row.id;
		} else if (profileId) {
			const deactivate = item.activation === "deactivate";
			const reactivate = item.activation === "reactivate";
			await tx
				.update(profiles)
				.set({
					...(item.desired.email ? { email: item.desired.email } : {}),
					fullName: item.desired.fullName || undefined,
					phone: item.desired.phone,
					departmentId,
					employmentStatus: item.desired.employmentStatus,
					syncIssue: item.desired.syncIssue,
					syncedAt: now,
					...(deactivate
						? {
								isActive: false,
								deactivatedAt: now,
								deactivatedBy: null,
								deactivationReason: DEACTIVATION_REASON,
								deactivationSource: "sync",
							}
						: {}),
					...(reactivate
						? {
								isActive: true,
								deactivatedAt: null,
								deactivatedBy: null,
								deactivationReason: null,
								deactivationSource: null,
							}
						: {}),
					...(item.changes.length > 0 ? { updatedAt: now } : {}),
				})
				.where(eq(profiles.id, profileId));

			if (item.changes.includes("departamento")) {
				await audit(tx, {
					actorId: null,
					action: "profile.department_changed",
					tableName: "profiles",
					recordId: profileId,
					oldData: { departmentId: currentDept.get(profileId) ?? null },
					newData: { departmentId },
					metadata: { source: "directory", issue: item.desired.syncIssue },
				});
			}
			if (deactivate || reactivate) {
				await audit(tx, {
					actorId: null,
					action: deactivate ? "profile.deactivated" : "profile.reactivated",
					tableName: "profiles",
					recordId: profileId,
					newData: { employmentStatus: item.desired.employmentStatus },
					metadata: { source: "directory" },
				});
			}
		}

		if (profileId) touched.push(profileId);
		item.localId = profileId;
	}

	// Pertenencias: se reconstruyen por perfil, con sólo los departamentos que
	// existen aquí.
	if (touched.length > 0) {
		await tx
			.delete(profileDepartments)
			.where(inArray(profileDepartments.profileId, touched));
	}
	const memberships = plan.profiles.flatMap((item) => {
		if (!item.localId) return [];
		return item.memberships.flatMap((m) => {
			const departmentId = localOf.get(m.departmentId);
			return departmentId
				? [
						{
							profileId: item.localId as string,
							departmentId,
							isHead: m.isHead,
							slot: m.slot,
						},
					]
				: [];
		});
	});
	if (memberships.length > 0) {
		await tx
			.insert(profileDepartments)
			.values(memberships)
			.onConflictDoNothing();
	}

	await audit(tx, {
		actorId: null,
		action: "directory.sync_completed",
		tableName: "directory_sync_runs",
		newData: summary,
		metadata: { source: "directory" },
	});
}

// ── La fuente y el estado ────────────────────────────────────────────────────

let source: DirectorySource | null = null;

/**
 * La fuente que usan el trabajo de fondo y el botón de sincronizar. Es una sola
 * para todo el proceso: conserva el token de sesión de la cuenta de servicio, y
 * `sign-in` del IS está limitado a 10 por minuto.
 */
export function getDirectorySource(): DirectorySource {
	source ??= new IdentityDirectory();
	return source;
}

/** Para las pruebas: sustituye la fuente (y `null` la restablece). */
export function useDirectorySource(replacement: DirectorySource | null): void {
	source = replacement;
}

/** ¿Hay credenciales de la cuenta de servicio? Sin ellas no hay sincronización. */
export function isDirectoryConfigured(): boolean {
	const { serviceEmail, servicePassword, serviceKey } = config.directory;
	return Boolean(serviceEmail && servicePassword && serviceKey);
}

/** Sincroniza y aplica con la fuente de proceso. Lo llama el trabajo de fondo. */
export function syncDirectoryNow(): Promise<SyncResult> {
	return runDirectorySync(getDirectorySource(), "commit");
}

export async function getDirectoryStatus(): Promise<DirectoryStatus> {
	const [lastRun] = await db
		.select()
		.from(directorySyncRuns)
		.orderBy(desc(directorySyncRuns.startedAt))
		.limit(1);

	const [lastSuccess] = await db
		.select({ finishedAt: directorySyncRuns.finishedAt })
		.from(directorySyncRuns)
		.where(
			and(
				eq(directorySyncRuns.mode, "commit"),
				eq(directorySyncRuns.status, "completed"),
				isNotNull(directorySyncRuns.finishedAt),
			),
		)
		.orderBy(desc(directorySyncRuns.startedAt))
		.limit(1);

	const [{ count: pending } = { count: 0 }] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(profiles)
		.where(and(isNotNull(profiles.syncIssue), eq(profiles.isActive, true)));

	const configured = isDirectoryConfigured();
	const lastSuccessAt = lastSuccess?.finishedAt ?? null;
	const stale =
		configured &&
		(!lastSuccessAt ||
			Date.now() - lastSuccessAt.getTime() > config.directory.staleAfterMs);

	return {
		configured,
		authoritative: isDirectoryAuthoritative(),
		intervalMs: config.directory.syncIntervalMs,
		staleAfterMs: config.directory.staleAfterMs,
		lastRun: lastRun
			? {
					id: lastRun.id,
					mode: lastRun.mode as "dry_run" | "commit",
					status: lastRun.status as "running" | "completed" | "failed",
					startedAt: lastRun.startedAt.toISOString(),
					finishedAt: lastRun.finishedAt?.toISOString() ?? null,
					errorMessage: lastRun.errorMessage,
					summary: lastRun.summary ?? null,
				}
			: null,
		lastSuccessAt: lastSuccessAt?.toISOString() ?? null,
		stale,
		pendingProfiles: pending,
	};
}
