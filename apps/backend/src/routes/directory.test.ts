import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { type AppRole, appRoleSchema } from "@elineas/validations";
import { eq, inArray, like, sql } from "drizzle-orm";

/**
 * Directorio central: ruta de estado y de «sincronizar ahora», y el ámbito de un
 * jefe por jerarquía. Contra la base de desarrollo, con el Identity Server
 * sustituido (mismo esquema que `departments.test.ts`).
 *
 * El «sincronizar» sólo se prueba por sus **fallos** y por la autorización: un
 * éxito aplicaría una foto falsa sobre la base compartida y marcaría como ausentes
 * los departamentos reales (la aplicación del plan ya está probada, revertida, en
 * `directory-sync.test.ts`).
 */

mock.module("#/lib/identity", () => ({
	IdentityError: class IdentityError extends Error {},
	signIn: async () => {
		throw new Error("signIn no se usa en estas pruebas");
	},
	signOut: async () => {},
	refreshJwt: async () => null,
	verifyJwt: async (token: string) => {
		const [, identityUserId] = token.split("|");
		if (!identityUserId) return null;
		return {
			identityUserId,
			email: `${identityUserId}@test.local`,
			name: identityUserId,
		};
	},
	fetchRoles: async (sessionToken: string): Promise<AppRole[]> => {
		const [, , roles] = sessionToken.split("|");
		return (roles ?? "")
			.split(",")
			.filter(Boolean)
			.map((role) => appRoleSchema.parse(role));
	},
}));

const { createApp } = await import("#/app.ts");
const { db } = await import("#/db");
const {
	auditLog,
	departmentClosure,
	departments,
	directorySyncRuns,
	notifications,
	profileDepartments,
	profiles,
} = await import("#/db/schema");
const { DirectoryError } = await import("#/lib/directory.ts");
const { useDirectorySource } = await import("#/services/directory-sync.ts");

const app = createApp();
const TAG = `zz-test-${crypto.randomUUID().slice(0, 8)}`;

type TestUser = { identityUserId: string; cookie: string };

function testUser(name: string, roles: AppRole[]): TestUser {
	const identityUserId = `${TAG}-${name}`;
	return {
		identityUserId,
		cookie: `ca_session=sess|${identityUserId}|${roles.join(",")}; ca_jwt=jwt|${identityUserId}`,
	};
}

const employee = testUser("employee", ["employee"]);
const head = testUser("head", ["department_head"]);
const lonelyHead = testUser("lonely-head", ["department_head"]);
const manager = testUser("manager", ["global_manager"]);

const request = (path: string, as?: TestUser, method = "GET") =>
	app.request(path, { method, headers: as ? { Cookie: as.cookie } : {} });

let parentId = "";
let childId = "";
let failedRunMarker = "";

beforeAll(async () => {
	for (const who of [employee, head, lonelyHead, manager]) {
		expect((await request("/api/me/permissions", who)).status).toBe(200);
	}

	const [parent] = await db
		.insert(departments)
		.values({ name: `${TAG} Padre`, identityDepartmentId: `${TAG}-P` })
		.returning();
	const [child] = await db
		.insert(departments)
		.values({
			name: `${TAG} Hijo`,
			identityDepartmentId: `${TAG}-C`,
			parentId: parent?.id,
		})
		.returning();
	if (!parent || !child) throw new Error("fixture");
	parentId = parent.id;
	childId = child.id;

	await db.insert(departmentClosure).values([
		{ ancestorId: parentId, descendantId: parentId, depth: 0 },
		{ ancestorId: childId, descendantId: childId, depth: 0 },
		{ ancestorId: parentId, descendantId: childId, depth: 1 },
	]);

	// `head` es jefe del padre en el IS; `lonelyHead` tiene el mismo rol pero ninguna
	// jefatura.
	const [headRow] = await db
		.select()
		.from(profiles)
		.where(eq(profiles.identityUserId, head.identityUserId));
	if (!headRow) throw new Error("fixture");
	await db
		.update(profiles)
		.set({ departmentId: parentId })
		.where(eq(profiles.id, headRow.id));
	await db
		.insert(profileDepartments)
		.values({ profileId: headRow.id, departmentId: parentId, isHead: true });
});

afterAll(async () => {
	useDirectorySource(null);
	const ids = (
		await db
			.select({ id: profiles.id })
			.from(profiles)
			.where(sql`${profiles.identityUserId} like ${`${TAG}%`}`)
	).map((r) => r.id);
	const deptIds = (
		await db
			.select({ id: departments.id })
			.from(departments)
			.where(like(departments.name, `${TAG}%`))
	).map((r) => r.id);

	if (deptIds.length > 0) {
		await db
			.update(profiles)
			.set({ departmentId: null })
			.where(inArray(profiles.departmentId, deptIds));
	}
	if (ids.length > 0) {
		await db.delete(notifications).where(inArray(notifications.userId, ids));
		await db.delete(auditLog).where(inArray(auditLog.actorId, ids));
		await db.delete(profiles).where(inArray(profiles.id, ids));
	}
	await db.delete(departments).where(like(departments.name, `${TAG}%`));
	await db
		.delete(notifications)
		.where(sql`${notifications.body} like ${`${TAG}%`}`);
	if (failedRunMarker) {
		await db
			.delete(directorySyncRuns)
			.where(eq(directorySyncRuns.errorMessage, failedRunMarker));
	}
});

describe("autorización", () => {
	test("sin sesión → 401", async () => {
		expect((await request("/api/directory/status")).status).toBe(401);
	});

	test("employee y jefe → 403 en las dos rutas", async () => {
		for (const who of [employee, head]) {
			expect((await request("/api/directory/status", who)).status).toBe(403);
			expect((await request("/api/directory/sync", who, "POST")).status).toBe(
				403,
			);
		}
	});
});

describe("estado", () => {
	test("el gestor global ve la configuración y el aviso de copia vieja", async () => {
		const res = await request("/api/directory/status", manager);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			configured: boolean;
			intervalMs: number;
			stale: boolean;
			pendingProfiles: number;
		};
		expect(typeof body.configured).toBe("boolean");
		expect(body.intervalMs).toBeGreaterThan(0);
		expect(typeof body.stale).toBe("boolean");
		expect(body.pendingProfiles).toBeGreaterThanOrEqual(0);
	});
});

describe("sincronizar ahora", () => {
	test("si el IS no responde → 503 con el motivo, y la corrida queda como fallida", async () => {
		failedRunMarker = `IS caído (${TAG})`;
		useDirectorySource({
			fetchSnapshot: async () => {
				throw new DirectoryError(503, failedRunMarker);
			},
		});

		const res = await request("/api/directory/sync", manager, "POST");
		// Con o sin credenciales en este entorno, el resultado es el mismo: 503.
		expect(res.status).toBe(503);
		const body = (await res.json()) as { error: string };
		expect(body.error.length).toBeGreaterThan(0);

		const status = (await (
			await request("/api/directory/status", manager)
		).json()) as { configured: boolean; lastRun: { status: string } | null };
		if (status.configured) expect(status.lastRun?.status).toBe("failed");
	});
});

describe("ámbito por jerarquía", () => {
	test("el jefe del padre alcanza al hijo; quien no tiene la jefatura, no", async () => {
		const asHead = await request(`/api/departments/${childId}/members`, head);
		expect(asHead.status).toBe(200);

		const asLonely = await request(
			`/api/departments/${childId}/members`,
			lonelyHead,
		);
		expect(asLonely.status).toBe(403);
	});

	test("ser jefe del hijo no da acceso al padre (la herencia va hacia abajo)", async () => {
		const [row] = await db
			.select()
			.from(profiles)
			.where(eq(profiles.identityUserId, lonelyHead.identityUserId));
		if (!row) throw new Error("fixture");
		await db
			.insert(profileDepartments)
			.values({ profileId: row.id, departmentId: childId, isHead: true });

		expect(
			(await request(`/api/departments/${childId}/members`, lonelyHead)).status,
		).toBe(200);
		expect(
			(await request(`/api/departments/${parentId}/members`, lonelyHead))
				.status,
		).toBe(403);
	});
});

describe("el IS manda (DIRECTORY_AUTHORITATIVE)", () => {
	const send = (path: string, method: string, body?: unknown, as = manager) =>
		app.request(path, {
			method,
			headers: { Cookie: as.cookie, "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});

	const withAuthority = async (work: () => Promise<void>) => {
		process.env.DIRECTORY_AUTHORITATIVE = "true";
		try {
			await work();
		} finally {
			delete process.env.DIRECTORY_AUTHORITATIVE;
		}
	};

	test("apagado (por defecto) se puede crear y renombrar como siempre", async () => {
		const created = await send("/api/departments", "POST", {
			name: `${TAG} Local`,
		});
		expect(created.status).toBe(201);
		const { id } = (await created.json()) as { id: string };
		expect(
			(
				await send(`/api/departments/${id}`, "PATCH", {
					name: `${TAG} Local 2`,
				})
			).status,
		).toBe(200);
		expect((await send(`/api/departments/${id}`, "DELETE")).status).toBe(200);
	});

	test("encendido: crear, renombrar y borrar departamentos → 409 con dónde hacerlo", async () => {
		await withAuthority(async () => {
			const create = await send("/api/departments", "POST", {
				name: `${TAG} Nuevo`,
			});
			expect(create.status).toBe(409);
			expect(((await create.json()) as { error: string }).error).toContain(
				"sistema central",
			);

			expect(
				(
					await send(`/api/departments/${childId}`, "PATCH", {
						name: `${TAG} Otro`,
					})
				).status,
			).toBe(409);
			expect((await send(`/api/departments/${childId}`, "DELETE")).status).toBe(
				409,
			);
		});
	});

	test("encendido: lo que es de este sistema sigue funcionando", async () => {
		await withAuthority(async () => {
			// Grupos de descanso y pausa no vienen del IS.
			expect(
				(
					await send(`/api/departments/${childId}`, "PATCH", {
						restGroupsEnabled: true,
					})
				).status,
			).toBe(200);
			expect(
				(
					await send(`/api/departments/${childId}/pause`, "POST", {
						reason: "prueba",
					})
				).status,
			).toBe(200);
			expect(
				(await send(`/api/departments/${childId}/resume`, "POST")).status,
			).toBe(200);
		});
	});

	test("encendido: asignar departamento o teléfono a una persona → 409", async () => {
		const [row] = await db
			.select()
			.from(profiles)
			.where(eq(profiles.identityUserId, employee.identityUserId));
		if (!row) throw new Error("fixture");

		await withAuthority(async () => {
			expect(
				(await send(`/api/users/${row.id}`, "PATCH", { departmentId: childId }))
					.status,
			).toBe(409);
			expect(
				(
					await send(`/api/users/${row.id}`, "PATCH", {
						phone: "+5352345678",
					})
				).status,
			).toBe(409);
			// Su propio teléfono tampoco.
			expect(
				(await send("/api/me", "PATCH", { phone: "+5352345678" }, employee))
					.status,
			).toBe(409);
			// Ni el ámbito adicional.
			expect(
				(
					await send(
						`/api/users/${row.id}/department-responsibilities`,
						"PUT",
						{ departmentIds: [childId] },
					)
				).status,
			).toBe(409);
		});
	});

	test("encendido: no se fuerza el departamento de los gestores globales (RN-03.6)", async () => {
		const { appConfig } = await import("#/db/schema");
		const { invalidateConfigCache, setConfig } = await import(
			"#/services/config.ts"
		);
		const KEY = "global_manager_department_id";
		const [saved] = await db
			.select()
			.from(appConfig)
			.where(eq(appConfig.key, KEY));
		try {
			const [before] = await db
				.select()
				.from(profiles)
				.where(eq(profiles.identityUserId, manager.identityUserId));
			if (!before) throw new Error("fixture");
			await setConfig({ [KEY]: parentId }, { profileId: before.id });
			await withAuthority(async () => {
				// Con el interruptor apagado, los ingresos previos pudieron forzarlo (RN-03.6).
				expect((await request("/api/me/permissions", manager)).status).toBe(
					200,
				);
				const [after] = await db
					.select()
					.from(profiles)
					.where(eq(profiles.identityUserId, manager.identityUserId));
				expect(after?.departmentId).toBe(before.departmentId);
				expect(after?.departmentId).not.toBe(parentId);
			});
		} finally {
			await db.delete(appConfig).where(eq(appConfig.key, KEY));
			if (saved) await db.insert(appConfig).values(saved);
			invalidateConfigCache();
		}
	});

	test("el estado informa del modo", async () => {
		await withAuthority(async () => {
			const status = (await (
				await request("/api/directory/status", manager)
			).json()) as { authoritative: boolean };
			expect(status.authoritative).toBe(true);
		});
	});
});
