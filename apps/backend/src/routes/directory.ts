import { directorySpec } from "@elineas/contracts";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { DirectoryError } from "#/lib/directory.ts";
import { requireAuth, requireRole } from "#/middleware/auth";
import {
	getDirectoryStatus,
	isDirectoryConfigured,
	syncDirectoryNow,
} from "#/services/directory-sync.ts";

/**
 * Directorio central (Identity Server). Montado en `/api/directory`.
 *
 * **Un solo `requireRole("global_manager")` para todo el router**: la barrera no
 * puede depender de que alguien la repita en la siguiente ruta. Lo que se ve y se
 * dispara aquí es la copia de personas y departamentos, no su edición: eso se hace
 * en el Identity Server.
 */
export const directory = new Hono();

directory.use("*", requireAuth);
directory.use("*", requireRole("global_manager"));

directory.get("/status", async (c) => {
	return c.json(
		directorySpec.status.response.parse(await getDirectoryStatus()),
	);
});

/**
 * «Sincronizar ahora». Aplica de verdad (es lo mismo que hace el trabajo de
 * fondo), y por eso respeta el modo mantenimiento como cualquier escritura.
 */
directory.post("/sync", async (c) => {
	if (!isDirectoryConfigured()) {
		throw new HTTPException(503, {
			message:
				"La sincronización con el directorio central no está configurada en este servidor.",
		});
	}

	try {
		const result = await syncDirectoryNow();
		return c.json(
			directorySpec.sync.response.parse({
				runId: result.runId,
				summary: result.summary,
			}),
		);
	} catch (error) {
		// Que el IS no responda es un 503: «vuelve a intentarlo», no un fallo propio.
		if (error instanceof DirectoryError) {
			throw new HTTPException(503, { message: error.message });
		}
		throw error;
	}
});
