import {
	directoryStatusSchema,
	directorySyncResultSchema,
} from "@elineas/validations";

/**
 * Sincronización con el directorio central. Todo exige `global_manager`.
 *
 * Personas y departamentos los gestiona el Identity Server; aquí sólo se lee su
 * copia. Estas dos rutas son la vista de esa copia y el botón de «sincronizar
 * ahora», no una forma de editarla.
 */
export const directorySpec = {
	status: {
		method: "GET",
		path: "/api/directory/status",
		response: directoryStatusSchema,
	},
	sync: {
		method: "POST",
		path: "/api/directory/sync",
		response: directorySyncResultSchema,
	},
} as const;
