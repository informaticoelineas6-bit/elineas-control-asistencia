import { taskRequestsSpec } from "@elineas/contracts";
import type { CreateTaskRequestInput, TaskRequest } from "@elineas/validations";
import {
	queryOptions,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { apiJson } from "#/lib/api-client.ts";

/** Solicitudes de tarea al equipo de Elineas. Las rutas salen del contrato. */
export const taskRequestsQueryKey = ["task-requests"] as const;

export const taskRequestsQueryOptions = () =>
	queryOptions({
		queryKey: taskRequestsQueryKey,
		queryFn: (): Promise<TaskRequest[]> =>
			apiJson(taskRequestsSpec.list.path, taskRequestsSpec.list.response),
		// El equipo las mueve: se refresca sola mientras la página está abierta.
		refetchInterval: 60_000,
		retry: false,
	});

export function useCreateTaskRequest() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (input: CreateTaskRequestInput) =>
			apiJson(taskRequestsSpec.create.path, taskRequestsSpec.create.response, {
				method: taskRequestsSpec.create.method,
				body: JSON.stringify(taskRequestsSpec.create.body.parse(input)),
			}),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: taskRequestsQueryKey });
		},
	});
}
