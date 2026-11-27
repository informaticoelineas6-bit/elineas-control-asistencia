import { describe, expect, test } from "bun:test";
import type { DirectoryPerson, DirectorySnapshot } from "#/lib/directory.ts";
import {
	buildClosure,
	choosePrimary,
	type LocalDepartment,
	type LocalProfile,
	planDepartments,
	planSync,
	summarizePlan,
} from "#/services/directory-rules.ts";

/**
 * Reglas de la sincronización con el directorio central (diseño del directorio).
 * Puras: sin base ni red.
 */

const dept = (
	id: string,
	name: string,
	parentId: string | null = null,
	active = true,
) => ({
	id,
	name,
	parentId,
	active,
});

const local = (
	over: Partial<LocalDepartment> & { id: string; name: string },
): LocalDepartment => ({
	identityDepartmentId: null,
	parentId: null,
	sourceDeletedAt: null,
	...over,
});

describe("departamentos", () => {
	test("crea los nuevos y vincula por nombre sin distinguir mayúsculas", () => {
		const plan = planDepartments(
			[dept("is-1", "Transporte"), dept("is-2", "Picker")],
			[local({ id: "l-1", name: "transporte" })],
		);
		expect(plan.link).toEqual([
			{ localId: "l-1", identityId: "is-1", name: "Transporte" },
		]);
		// El nombre local difiere sólo en mayúsculas: se alinea con el del IS.
		expect(plan.rename).toEqual([
			{ localId: "l-1", from: "transporte", to: "Transporte" },
		]);
		expect(plan.create).toEqual([{ identityId: "is-2", name: "Picker" }]);
	});

	test("renombra uno ya vinculado", () => {
		const plan = planDepartments(
			[dept("is-1", "Logística")],
			[local({ id: "l-1", name: "Transporte", identityDepartmentId: "is-1" })],
		);
		expect(plan.rename).toEqual([
			{ localId: "l-1", from: "Transporte", to: "Logística" },
		]);
		expect(plan.create).toHaveLength(0);
	});

	test("un nombre ocupado por otro departamento vinculado es un conflicto", () => {
		const plan = planDepartments(
			[dept("is-1", "Ventas"), dept("is-2", "ventas")],
			[local({ id: "l-1", name: "Ventas", identityDepartmentId: "is-1" })],
		);
		expect(plan.conflicts).toEqual([
			{ identityId: "is-2", name: "ventas", reason: "nombre_en_uso" },
		]);
		expect(plan.create).toHaveLength(0);
	});

	test("marca como ausente el que desaparece o se inactiva, sin borrarlo", () => {
		const plan = planDepartments(
			[dept("is-1", "A", null, false)],
			[
				local({ id: "l-1", name: "A", identityDepartmentId: "is-1" }),
				local({ id: "l-2", name: "B", identityDepartmentId: "is-2" }),
			],
		);
		expect(plan.markDeleted.map((d) => d.localId).sort()).toEqual([
			"l-1",
			"l-2",
		]);
	});

	test("restaura el que vuelve a aparecer", () => {
		const plan = planDepartments(
			[dept("is-1", "A")],
			[
				local({
					id: "l-1",
					name: "A",
					identityDepartmentId: "is-1",
					sourceDeletedAt: new Date(),
				}),
			],
		);
		expect(plan.restore).toEqual([{ localId: "l-1", name: "A" }]);
		expect(plan.markDeleted).toHaveLength(0);
	});

	test("los locales sin pareja se dejan como están", () => {
		const plan = planDepartments(
			[dept("is-1", "A")],
			[local({ id: "l-9", name: "Gestores" })],
		);
		expect(plan.localOnly).toEqual([{ localId: "l-9", name: "Gestores" }]);
	});

	test("un padre que no sobrevive deja al hijo en la raíz", () => {
		const plan = planDepartments(
			[dept("is-2", "Hijo", "is-1"), dept("is-1", "Padre", null, false)],
			[],
		);
		expect(plan.parents.get("is-2")).toBeNull();
	});
});

describe("cierre de la jerarquía", () => {
	test("incluye la propia fila y todos los ancestros con su distancia", () => {
		const rows = buildClosure(
			new Map<string, string | null>([
				["a", null],
				["b", "a"],
				["c", "b"],
			]),
		);
		const has = (anc: string, desc: string, depth: number) =>
			rows.some(
				(r) =>
					r.ancestorId === anc && r.descendantId === desc && r.depth === depth,
			);
		expect(has("a", "a", 0)).toBe(true);
		expect(has("a", "c", 2)).toBe(true);
		expect(has("b", "c", 1)).toBe(true);
		expect(rows).toHaveLength(6);
	});

	test("un ciclo no cuelga el cálculo", () => {
		const rows = buildClosure(
			new Map<string, string | null>([
				["a", "b"],
				["b", "a"],
			]),
		);
		expect(rows.length).toBeLessThan(10);
	});
});

describe("departamento principal", () => {
	const all = new Set(["d1", "d2"]);
	const m = (
		departmentId: string,
		slot: "primary" | "secondary" | null = null,
	) => ({
		departmentId,
		isHead: false,
		slot,
	});

	test("ninguno → sin_departamento", () => {
		expect(choosePrimary([], all)).toEqual({
			departmentIdentityId: null,
			issue: "sin_departamento",
		});
	});
	test("uno solo, aunque no tenga ranura", () => {
		expect(choosePrimary([m("d1")], all).departmentIdentityId).toBe("d1");
	});
	test("varios: gana el de ranura primary", () => {
		expect(
			choosePrimary([m("d1", "secondary"), m("d2", "primary")], all)
				.departmentIdentityId,
		).toBe("d2");
	});
	test("varios sin principal único → ambiguo, sin elegir al azar", () => {
		expect(choosePrimary([m("d1"), m("d2")], all)).toEqual({
			departmentIdentityId: null,
			issue: "principal_ambiguo",
		});
		expect(
			choosePrimary([m("d1", "primary"), m("d2", "primary")], all).issue,
		).toBe("principal_ambiguo");
	});
	test("un departamento que no existe aquí no se puede elegir", () => {
		expect(choosePrimary([m("d9")], all).issue).toBe(
			"departamento_no_disponible",
		);
	});
});

describe("personas", () => {
	const person = (over: Partial<DirectoryPerson> = {}): DirectoryPerson => ({
		userId: "u1",
		email: "a@x.com",
		fullName: "Ana Pérez",
		phone: null,
		status: "active",
		active: true,
		hasEmployeeRecord: true,
		memberships: [{ departmentId: "is-1", isHead: false, slot: null }],
		...over,
	});
	const snap = (people: DirectoryPerson[]): DirectorySnapshot => ({
		departments: [dept("is-1", "Transporte")],
		people,
		fetchedAt: new Date(),
	});
	const profile = (over: Partial<LocalProfile> = {}): LocalProfile => ({
		id: "p1",
		identityUserId: "u1",
		email: "a@x.com",
		fullName: "Ana Pérez",
		phone: null,
		departmentId: "l-1",
		isActive: true,
		deactivationSource: null,
		employmentStatus: "active",
		syncIssue: null,
		...over,
	});
	const state = (profiles: LocalProfile[]) => ({
		departments: [
			local({ id: "l-1", name: "Transporte", identityDepartmentId: "is-1" }),
		],
		profiles,
	});

	test("crea el perfil de quien tiene cuenta y ficha y no existe aquí", () => {
		const plan = planSync(snap([person()]), state([]));
		expect(plan.profiles).toHaveLength(1);
		expect(plan.profiles[0]).toMatchObject({
			action: "create",
			desired: { departmentIdentityId: "is-1", syncIssue: null, active: true },
		});
	});

	test("sin cambios no hay nada que escribir en el perfil", () => {
		const plan = planSync(snap([person()]), state([profile()]));
		expect(plan.profiles[0]?.changes).toEqual([]);
		expect(summarizePlan(plan).perfiles.conCambios).toBe(0);
	});

	test("detecta el cambio de departamento", () => {
		const plan = planSync(
			snap([person({ memberships: [] })]),
			state([profile()]),
		);
		expect(plan.profiles[0]?.changes).toContain("departamento");
		expect(plan.profiles[0]?.desired.syncIssue).toBe("sin_departamento");
	});

	test("omite lo que no puede tener perfil", () => {
		const plan = planSync(
			snap([
				person({ userId: null }),
				person({ userId: "u2", hasEmployeeRecord: false }),
				person({ userId: "u3", status: "terminated", active: false }),
			]),
			state([]),
		);
		expect(plan.skipped).toEqual({
			sinCuenta: 1,
			sinFicha: 1,
			bajaSinPerfil: 1,
		});
		expect(plan.profiles).toHaveLength(0);
	});

	test("una baja en el IS desactiva el perfil", () => {
		const plan = planSync(
			snap([person({ status: "terminated", active: false })]),
			state([profile()]),
		);
		expect(plan.profiles[0]?.activation).toBe("deactivate");
	});

	test("sólo se reactiva solo lo que se desactivó por sincronización", () => {
		const auto = planSync(
			snap([person()]),
			state([profile({ isActive: false, deactivationSource: "sync" })]),
		);
		expect(auto.profiles[0]?.activation).toBe("reactivate");

		const manual = planSync(
			snap([person()]),
			state([profile({ isActive: false, deactivationSource: "manual" })]),
		);
		expect(manual.profiles[0]?.activation).toBeNull();
		expect(manual.manualInactiveKept).toBe(1);

		// Una baja anterior a la columna (origen nulo) cuenta como manual.
		const legacy = planSync(
			snap([person()]),
			state([profile({ isActive: false })]),
		);
		expect(legacy.profiles[0]?.activation).toBeNull();
	});

	test("un teléfono inválido queda nulo y se cuenta", () => {
		const plan = planSync(
			snap([person({ phone: "12345" })]),
			state([profile({ phone: "+5352345678" })]),
		);
		expect(plan.invalidPhones).toBe(1);
		expect(plan.profiles[0]?.desired.phone).toBeNull();
	});

	test("cuenta los perfiles locales que ya no aparecen en el IS", () => {
		const plan = planSync(
			snap([person()]),
			state([profile(), profile({ id: "p2", identityUserId: "otro" })]),
		);
		expect(plan.notInDirectory).toBe(1);
	});
});
