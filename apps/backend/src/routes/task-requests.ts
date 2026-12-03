import { taskRequestsSpec } from "@elineas/contracts";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import {
	createTaskRequest,
	IdentityError,
	listTaskRequests,
	refreshJwt,
} from "#/lib/identity";
import { validate } from "#/lib/validate.ts";
import { getAuth, requireAuth, requireRole } from "#/middleware/auth";

/**
 * Solicitudes de tarea al equipo de Elineas. Montado en `/api/task-requests`.
 *
 * Sólo `superadmin`: es quien administra este sistema en el IS, y el IS exige
 * eso mismo para crear y ver solicitudes (si no, responde 403). Aquí no se
 * guarda nada: se reenvía con el JWT de quien tiene la sesión.
 */
export const taskRequests = new Hono();

taskRequests.use("*", requireAuth, requireRole("superadmin"));

/** JWT fresco de la sesión: el de la cookie puede estar a punto de caducar. */
async function bearerJwt(sessionToken: string): Promise<string> {
	const jwt = await refreshJwt(sessionToken);
	if (!jwt) {
		throw new HTTPException(401, {
			message: "La sesión expiró. Vuelve a iniciar sesión.",
		});
	}
	return jwt;
}

/** Un fallo del IS sale con su estado y mensaje, no como un 500 genérico. */
function asHttpError(error: unknown): never {
	if (error instanceof IdentityError) {
		throw new HTTPException(error.status as 401 | 403 | 502 | 503, {
			message: error.message,
		});
	}
	throw error;
}

taskRequests.get("/", async (c) => {
	const jwt = await bearerJwt(getAuth(c).sessionToken);
	try {
		return c.json(
			taskRequestsSpec.list.response.parse(await listTaskRequests(jwt)),
		);
	} catch (error) {
		return asHttpError(error);
	}
});

taskRequests.post(
	"/",
	validate("json", taskRequestsSpec.create.body),
	async (c) => {
		const jwt = await bearerJwt(getAuth(c).sessionToken);
		try {
			await createTaskRequest(jwt, c.req.valid("json"));
		} catch (error) {
			return asHttpError(error);
		}
		return c.json({ ok: true as const }, 201);
	},
);
