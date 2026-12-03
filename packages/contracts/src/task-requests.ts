import {
	createTaskRequestInputSchema,
	taskRequestSchema,
} from "@elineas/validations";
import { z } from "zod";

/**
 * Contrato de solicitudes de tarea al equipo de Elineas.
 *
 * El backend no guarda nada: reenvía al Identity Server con el JWT de quien
 * tiene la sesión, y es el IS quien decide si puede (sólo administra este
 * sistema quien tiene el rol de más alto nivel, y si no responde 403).
 */
export const taskRequestsSpec = {
	list: {
		method: "GET",
		path: "/api/task-requests",
		response: z.array(taskRequestSchema),
	},
	create: {
		method: "POST",
		path: "/api/task-requests",
		body: createTaskRequestInputSchema,
		response: z.object({ ok: z.literal(true) }),
	},
} as const;
