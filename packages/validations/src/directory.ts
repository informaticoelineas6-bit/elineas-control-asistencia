import { z } from "zod";

/**
 * Estado de la sincronización con el directorio central (Identity Server).
 *
 * `configured` dice si hay credenciales de la cuenta de servicio; sin ellas la
 * sincronización no existe y la pantalla debe decirlo, no quedarse muda.
 * `stale` es el aviso de la copia vieja: pasó más de `staleAfterMs` sin una
 * corrida buena (o nunca hubo una).
 */
export const directoryRunSchema = z.object({
	id: z.uuid(),
	mode: z.enum(["dry_run", "commit"]),
	status: z.enum(["running", "completed", "failed"]),
	startedAt: z.string(),
	finishedAt: z.string().nullable(),
	errorMessage: z.string().nullable(),
	summary: z.unknown().nullable(),
});

export const directoryStatusSchema = z.object({
	configured: z.boolean(),
	/** El directorio central manda: las operaciones locales equivalentes se rechazan. */
	authoritative: z.boolean(),
	intervalMs: z.number().int(),
	staleAfterMs: z.number().int(),
	/** La última corrida, buena o mala. */
	lastRun: directoryRunSchema.nullable(),
	/** Cuándo terminó la última sincronización aplicada con éxito. */
	lastSuccessAt: z.string().nullable(),
	stale: z.boolean(),
	/** Perfiles que, según el IS, no pueden marcar (sin departamento, ambiguo…). */
	pendingProfiles: z.number().int(),
});

export const directorySyncResultSchema = z.object({
	runId: z.uuid(),
	summary: z.unknown(),
});

export type DirectoryStatus = z.infer<typeof directoryStatusSchema>;
export type DirectorySyncResult = z.infer<typeof directorySyncResultSchema>;
