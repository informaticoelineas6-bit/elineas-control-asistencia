import { z } from "zod";

/**
 * Solicitudes de tarea al equipo de Elineas.
 *
 * Los datos viven en el Identity Server (`/api/tasks/systems/{slug}`); este
 * sistema sólo las crea y las consulta a nombre de quien tiene la sesión. El IS
 * exige además que esa persona administre ESTE sistema: ese permiso lo comprueba
 * él, no nosotros.
 */

export const TASK_REQUEST_TITLE_MAX = 150;
export const TASK_REQUEST_DESCRIPTION_MAX = 2000;
export const TASK_REQUEST_SUBTASK_MAX = 50;
export const TASK_REQUEST_SUBTASK_TITLE_MAX = 150;

export const taskPrioritySchema = z.enum(["high", "medium", "low"]);
export type TaskPriority = z.infer<typeof taskPrioritySchema>;

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
	high: "Alta",
	medium: "Media",
	low: "Baja",
};

/** received = recién llegada · in_progress = asignada o en curso · completed. */
export const taskRequestStatusSchema = z.enum([
	"received",
	"in_progress",
	"completed",
]);
export type TaskRequestStatus = z.infer<typeof taskRequestStatusSchema>;

export const TASK_REQUEST_STATUS_LABELS: Record<TaskRequestStatus, string> = {
	received: "Recibida",
	in_progress: "En curso",
	completed: "Completada",
};

export const createTaskRequestInputSchema = z.object({
	title: z
		.string()
		.trim()
		.min(1, "Escribe un título.")
		.max(
			TASK_REQUEST_TITLE_MAX,
			`El título debe tener menos de ${TASK_REQUEST_TITLE_MAX} caracteres.`,
		),
	description: z
		.string()
		.trim()
		.min(1, "Describe lo que necesitas.")
		.max(
			TASK_REQUEST_DESCRIPTION_MAX,
			`La descripción debe tener menos de ${TASK_REQUEST_DESCRIPTION_MAX} caracteres.`,
		),
	priority: taskPrioritySchema,
	/** «AAAA-MM-DD». Opcional. */
	dueDate: z
		.string()
		.regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha límite debe ser AAAA-MM-DD.")
		.optional(),
	/** Checklist inicial. Los títulos en blanco se descartan. */
	subtasks: z
		.array(
			z
				.string()
				.trim()
				.max(
					TASK_REQUEST_SUBTASK_TITLE_MAX,
					`Cada subtarea debe tener menos de ${TASK_REQUEST_SUBTASK_TITLE_MAX} caracteres.`,
				),
		)
		.transform((titles) => titles.filter((title) => title.length > 0))
		.pipe(
			z
				.array(z.string())
				.max(
					TASK_REQUEST_SUBTASK_MAX,
					`Como máximo ${TASK_REQUEST_SUBTASK_MAX} subtareas.`,
				),
		)
		.optional(),
});
export type CreateTaskRequestInput = z.input<
	typeof createTaskRequestInputSchema
>;

/** Una solicitud tal como la devuelve el IS (fechas ISO). */
export const taskRequestSchema = z.object({
	id: z.string(),
	title: z.string(),
	description: z.string().nullable(),
	priority: taskPrioritySchema,
	dueDate: z.string().nullable(),
	createdAt: z.string(),
	status: taskRequestStatusSchema,
	assignees: z.array(z.string()),
	subtasksTotal: z.number().int().nonnegative(),
	subtasksDone: z.number().int().nonnegative(),
});
export type TaskRequest = z.infer<typeof taskRequestSchema>;
