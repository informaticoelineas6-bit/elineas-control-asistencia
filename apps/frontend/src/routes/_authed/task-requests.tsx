import { createFileRoute } from "@tanstack/react-router";
import { RequireRole } from "#/modules/auth/require-role.tsx";
import { TaskRequestsPanel } from "#/modules/task-requests/task-requests-panel.tsx";

const PATH = "/task-requests" as const;

export const Route = createFileRoute("/_authed/task-requests")({
	component: () => (
		<RequireRole path={PATH}>
			<TaskRequestsPage />
		</RequireRole>
	),
});

/** "Crear solicitud": pedir una tarea al equipo de Elineas y ver su estado. */
function TaskRequestsPage() {
	return (
		<div className="w-full space-y-6">
			<div>
				<h1 className="text-2xl font-semibold">Crear solicitud</h1>
				<p className="mt-1 text-sm text-muted-foreground">
					Pide una tarea al equipo de Elineas y mira en qué va: recibida, en
					curso o completada.
				</p>
			</div>

			<TaskRequestsPanel />
		</div>
	);
}
