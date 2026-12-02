import { directorySpec } from "@elineas/contracts";
import type { DirectoryStatus } from "@elineas/validations";
import {
	queryOptions,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { apiJson } from "#/lib/api-client.ts";
import { departmentsQueryKey } from "#/modules/departments/api.ts";
import { usersQueryKey } from "#/modules/users/api.ts";

/**
 * Directorio central (Identity Server): estado de la copia de personas y
 * departamentos y botón de «sincronizar ahora». Sólo `global_manager` y superior.
 */

export const directoryQueryKey = ["directory"] as const;

export const directoryStatusQueryOptions = () =>
	queryOptions({
		queryKey: [...directoryQueryKey, "status"] as const,
		queryFn: (): Promise<DirectoryStatus> =>
			apiJson(directorySpec.status.path, directorySpec.status.response),
		// El trabajo de fondo corre cada pocos minutos: una consulta cada minuto
		// basta para que «hace X min» no se quede mintiendo.
		refetchInterval: 60_000,
	});

export function useSyncDirectory() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: () =>
			apiJson(directorySpec.sync.path, directorySpec.sync.response, {
				method: directorySpec.sync.method,
			}),
		// Una sincronización puede cambiar departamentos y personas: se vuelve a leer todo.
		onSuccess: () =>
			Promise.all([
				queryClient.invalidateQueries({ queryKey: directoryQueryKey }),
				queryClient.invalidateQueries({ queryKey: departmentsQueryKey }),
				queryClient.invalidateQueries({ queryKey: usersQueryKey }),
			]),
	});
}
