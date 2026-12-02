import { describe, expect, test } from "bun:test";
import { and, eq, inArray, like } from "drizzle-orm";
import { db } from "#/db";
import {
	auditLog,
	departmentClosure,
	departments,
	directorySyncRuns,
	profileDepartments,
	profiles,
} from "#/db/schema";
import type { DirectorySnapshot, DirectorySource } from "#/lib/directory.ts";
import { planSync, summarizePlan } from "#/services/directory-rules.ts";
import { applyPlan, runDirectorySync } from "#/services/directory-sync.ts";

/**
 * Sincronización con el directorio central contra Postgres real, con el Identity
 * Server sustituido por una fuente falsa.
 *
 * Esta base se comparte con el entorno de desarrollo, y una sincronización de
 * verdad marcaría como ausentes todos los departamentos reales que la foto falsa no
 * trae. Por eso lo que se aplica va **dentro de una transacción que siempre se
 * revierte**, y sólo sobre filas de prueba con prefijo único.
 */

const PREFIX = `tst-dir-${crypto.randomUUID().slice(0, 8)}`;
class Rollback extends Error {}

async function inRolledBackTx(
	work: (
		tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
	) => Promise<void>,
) {
	await db
		.transaction(async (tx) => {
			await work(tx);
			throw new Rollback();
		})
		.catch((error) => {
			if (!(error instanceof Rollback)) throw error;
		});
}

describe("aplicar el plan", () => {
	test("vincula, crea, jerarquiza, da de baja y reconstruye pertenencias", async () => {
		await inRolledBackTx(async (tx) => {
			const [existing] = await tx
				.insert(departments)
				.values({ name: `${PREFIX} Transporte` })
				.returning();
			const [leaving] = await tx
				.insert(profiles)
				.values({
					identityUserId: `${PREFIX}-sale`,
					email: `${PREFIX}-sale@test.local`,
					fullName: "Sale Prueba",
					departmentId: existing?.id,
				})
				.returning();
			if (!existing || !leaving) throw new Error("fixture");

			const snapshot: DirectorySnapshot = {
				fetchedAt: new Date(),
				departments: [
					{
						id: `${PREFIX}-A`,
						name: `${PREFIX} transporte`,
						parentId: null,
						active: true,
					},
					{
						id: `${PREFIX}-B`,
						name: `${PREFIX} Picker`,
						parentId: `${PREFIX}-A`,
						active: true,
					},
				],
				people: [
					{
						userId: `${PREFIX}-nuevo`,
						email: `${PREFIX}-nuevo@test.local`,
						fullName: "Nuevo Prueba",
						phone: null,
						status: "active",
						active: true,
						hasEmployeeRecord: true,
						memberships: [
							{ departmentId: `${PREFIX}-B`, isHead: true, slot: null },
						],
					},
					{
						userId: `${PREFIX}-sale`,
						email: `${PREFIX}-sale@test.local`,
						fullName: "Sale Prueba",
						phone: null,
						status: "terminated",
						active: false,
						hasEmployeeRecord: true,
						memberships: [],
					},
				],
			};

			// Estado local = sólo las filas de prueba (ver la nota del archivo).
			const local = {
				departments: [
					{
						id: existing.id,
						name: existing.name,
						identityDepartmentId: null,
						parentId: null,
						sourceDeletedAt: null,
					},
				],
				profiles: [
					{
						id: leaving.id,
						identityUserId: leaving.identityUserId,
						email: leaving.email,
						fullName: leaving.fullName,
						phone: null,
						departmentId: existing.id,
						isActive: true,
						deactivationSource: null,
						employmentStatus: null,
						syncIssue: null,
					},
				],
			};

			const plan = planSync(snapshot, local);
			await applyPlan(tx, plan, local, summarizePlan(plan));

			const rows = await tx
				.select()
				.from(departments)
				.where(like(departments.name, `${PREFIX}%`));
			const a = rows.find((d) => d.identityDepartmentId === `${PREFIX}-A`);
			const b = rows.find((d) => d.identityDepartmentId === `${PREFIX}-B`);
			expect(a?.id).toBe(existing.id); // vinculado, no duplicado
			expect(a?.name).toBe(`${PREFIX} transporte`); // nombre alineado con el IS
			expect(b?.parentId).toBe(a?.id ?? null);

			const closure = await tx
				.select()
				.from(departmentClosure)
				.where(
					inArray(departmentClosure.descendantId, [a?.id ?? "", b?.id ?? ""]),
				);
			expect(
				closure.find((c) => c.ancestorId === a?.id && c.descendantId === b?.id)
					?.depth,
			).toBe(1);
			expect(
				closure.find((c) => c.ancestorId === b?.id && c.descendantId === b?.id)
					?.depth,
			).toBe(0);

			const [created] = await tx
				.select()
				.from(profiles)
				.where(eq(profiles.identityUserId, `${PREFIX}-nuevo`));
			expect(created?.departmentId).toBe(b?.id ?? null);
			expect(created?.syncIssue).toBeNull();

			const [gone] = await tx
				.select()
				.from(profiles)
				.where(eq(profiles.id, leaving.id));
			expect(gone?.isActive).toBe(false);
			expect(gone?.deactivationSource).toBe("sync");
			expect(gone?.deactivatedBy).toBeNull();

			const memberships = await tx
				.select()
				.from(profileDepartments)
				.where(eq(profileDepartments.profileId, created?.id ?? ""));
			expect(memberships).toHaveLength(1);
			expect(memberships[0]).toMatchObject({
				departmentId: b?.id,
				isHead: true,
			});

			const trail = await tx
				.select({ action: auditLog.action })
				.from(auditLog)
				.where(and(eq(auditLog.action, "directory.sync_completed")));
			expect(trail.length).toBeGreaterThan(0);
		});

		// Nada de lo anterior sobrevive a la reversión.
		const left = await db
			.select()
			.from(departments)
			.where(like(departments.name, `${PREFIX}%`));
		expect(left).toHaveLength(0);
	});

	test("repetirlo no cambia nada (idempotente)", async () => {
		await inRolledBackTx(async (tx) => {
			const snapshot: DirectorySnapshot = {
				fetchedAt: new Date(),
				departments: [
					{
						id: `${PREFIX}-X`,
						name: `${PREFIX} X`,
						parentId: null,
						active: true,
					},
				],
				people: [
					{
						userId: `${PREFIX}-p`,
						email: `${PREFIX}-p@test.local`,
						fullName: "P Prueba",
						phone: null,
						status: "active",
						active: true,
						hasEmployeeRecord: true,
						memberships: [
							{ departmentId: `${PREFIX}-X`, isHead: false, slot: null },
						],
					},
				],
			};
			const first = planSync(snapshot, { departments: [], profiles: [] });
			await applyPlan(
				tx,
				first,
				{ departments: [], profiles: [] },
				summarizePlan(first),
			);

			const dep = await tx
				.select()
				.from(departments)
				.where(eq(departments.identityDepartmentId, `${PREFIX}-X`));
			const prof = await tx
				.select()
				.from(profiles)
				.where(eq(profiles.identityUserId, `${PREFIX}-p`));
			const again = planSync(snapshot, {
				departments: dep.map((d) => ({
					id: d.id,
					name: d.name,
					identityDepartmentId: d.identityDepartmentId,
					parentId: d.parentId,
					sourceDeletedAt: d.sourceDeletedAt,
				})),
				profiles: prof.map((p) => ({
					id: p.id,
					identityUserId: p.identityUserId,
					email: p.email,
					fullName: p.fullName,
					phone: p.phone,
					departmentId: p.departmentId,
					isActive: p.isActive,
					deactivationSource: p.deactivationSource,
					employmentStatus: p.employmentStatus,
					syncIssue: p.syncIssue,
				})),
			});
			const summary = summarizePlan(again);
			expect(summary.departamentos.crear).toBe(0);
			expect(summary.departamentos.renombrar).toBe(0);
			expect(summary.perfiles.crear).toBe(0);
			expect(summary.perfiles.conCambios).toBe(0);
		});
	});
});

describe("simulación", () => {
	test("no escribe nada de dominio y deja constancia de la corrida", async () => {
		const before = await db.select({ id: departments.id }).from(departments);
		const source: DirectorySource = {
			fetchSnapshot: async () => ({
				fetchedAt: new Date(),
				departments: [
					{
						id: `${PREFIX}-S`,
						name: `${PREFIX} S`,
						parentId: null,
						active: true,
					},
				],
				people: [],
			}),
		};

		const result = await runDirectorySync(source, "dry_run");
		try {
			expect(result.mode).toBe("dry_run");
			expect(result.summary.departamentos.crear).toBe(1);

			const after = await db.select({ id: departments.id }).from(departments);
			expect(after.length).toBe(before.length);

			const [run] = await db
				.select()
				.from(directorySyncRuns)
				.where(eq(directorySyncRuns.id, result.runId));
			expect(run?.status).toBe("completed");
		} finally {
			await db
				.delete(directorySyncRuns)
				.where(eq(directorySyncRuns.id, result.runId));
		}
	});

	test("si el IS falla, la corrida queda como fallida y el error sale", async () => {
		const source: DirectorySource = {
			fetchSnapshot: async () => {
				throw new Error("IS caído");
			},
		};
		const countBefore = (
			await db.select({ id: directorySyncRuns.id }).from(directorySyncRuns)
		).length;
		await expect(runDirectorySync(source, "dry_run")).rejects.toThrow(
			"IS caído",
		);

		const failed = await db
			.select()
			.from(directorySyncRuns)
			.where(eq(directorySyncRuns.status, "failed"));
		const mine = failed.find((r) => r.errorMessage === "IS caído");
		expect(mine).toBeDefined();
		if (mine)
			await db
				.delete(directorySyncRuns)
				.where(eq(directorySyncRuns.id, mine.id));
		expect(
			(await db.select({ id: directorySyncRuns.id }).from(directorySyncRuns))
				.length,
		).toBe(countBefore);
	});
});
