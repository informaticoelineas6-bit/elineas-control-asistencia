import {
	TASK_PRIORITY_LABELS,
	TASK_REQUEST_DESCRIPTION_MAX,
	TASK_REQUEST_STATUS_LABELS,
	TASK_REQUEST_SUBTASK_MAX,
	TASK_REQUEST_SUBTASK_TITLE_MAX,
	TASK_REQUEST_TITLE_MAX,
	type TaskPriority,
	type TaskRequest,
	taskPrioritySchema,
} from "@elineas/validations";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Plus, X } from "lucide-react";
import { useState } from "react";
import {
	TablePagination,
	usePagination,
} from "#/components/table-pagination.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "#/components/ui/select.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { InlineError } from "#/modules/errors/inline-error.tsx";
import {
	taskRequestsQueryOptions,
	useCreateTaskRequest,
} from "#/modules/task-requests/api.ts";

const STATUS_VARIANT: Record<
	TaskRequest["status"],
	"outline" | "secondary" | "default"
> = {
	received: "outline",
	in_progress: "secondary",
	completed: "default",
};

const dateFormat = new Intl.DateTimeFormat("es", { dateStyle: "medium" });

/**
 * "Crear solicitud": pedir una tarea al equipo de Elineas y ver en qué va
 * (recibida, en curso o completada). Los datos viven en el Identity Server.
 */
export function TaskRequestsPanel() {
	const requests = useQuery(taskRequestsQueryOptions());
	const create = useCreateTaskRequest();

	const [title, setTitle] = useState("");
	const [description, setDescription] = useState("");
	const [priority, setPriority] = useState<TaskPriority>("medium");
	const [dueDate, setDueDate] = useState("");
	const [subtasks, setSubtasks] = useState<string[]>([]);

	const ready =
		title.trim().length > 0 &&
		description.trim().length > 0 &&
		!create.isPending;

	const onSubmit = (event: React.FormEvent) => {
		event.preventDefault();
		if (!ready) return;

		create.mutate(
			{
				title,
				description,
				priority,
				...(dueDate ? { dueDate } : {}),
				subtasks,
			},
			{
				onSuccess: () => {
					setTitle("");
					setDescription("");
					setPriority("medium");
					setDueDate("");
					setSubtasks([]);
				},
			},
		);
	};

	const list = requests.data ?? [];
	const pagination = usePagination(list);

	return (
		<div className="space-y-6">
			<form
				onSubmit={onSubmit}
				className="space-y-4 rounded-xl border p-4 sm:p-5"
			>
				<div>
					<h2 className="font-medium">Nueva solicitud</h2>
					<p className="mt-0.5 text-sm text-muted-foreground">
						Pide una tarea al equipo de Elineas. Te llega a su tablero y aquí
						abajo puedes ver en qué va.
					</p>
				</div>

				<div className="space-y-2">
					<Label htmlFor="request-title">Título</Label>
					<Input
						id="request-title"
						maxLength={TASK_REQUEST_TITLE_MAX}
						value={title}
						onChange={(event) => setTitle(event.target.value)}
					/>
				</div>

				<div className="space-y-2">
					<Label htmlFor="request-description">Qué necesitas</Label>
					<Textarea
						id="request-description"
						maxLength={TASK_REQUEST_DESCRIPTION_MAX}
						value={description}
						onChange={(event) => setDescription(event.target.value)}
					/>
				</div>

				<div className="grid gap-4 sm:grid-cols-2">
					<div className="space-y-2">
						<Label htmlFor="request-priority">Prioridad</Label>
						<Select
							value={priority}
							onValueChange={(value) => setPriority(value as TaskPriority)}
						>
							<SelectTrigger id="request-priority" className="w-full">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{taskPrioritySchema.options.map((option) => (
									<SelectItem key={option} value={option}>
										{TASK_PRIORITY_LABELS[option]}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<div className="space-y-2">
						<Label htmlFor="request-due">Fecha límite (opcional)</Label>
						<Input
							id="request-due"
							type="date"
							value={dueDate}
							onChange={(event) => setDueDate(event.target.value)}
						/>
					</div>
				</div>

				<fieldset className="space-y-2">
					<legend className="text-sm font-medium">Subtareas (opcional)</legend>
					{subtasks.map((subtask, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: filas sin id, solo se añade y quita
						<div key={index} className="flex gap-2">
							<Input
								aria-label={`Subtarea ${index + 1}`}
								maxLength={TASK_REQUEST_SUBTASK_TITLE_MAX}
								value={subtask}
								onChange={(event) =>
									setSubtasks((current) =>
										current.map((value, i) =>
											i === index ? event.target.value : value,
										),
									)
								}
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								aria-label={`Quitar subtarea ${index + 1}`}
								onClick={() =>
									setSubtasks((current) =>
										current.filter((_, i) => i !== index),
									)
								}
							>
								<X />
							</Button>
						</div>
					))}
					{subtasks.length < TASK_REQUEST_SUBTASK_MAX && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => setSubtasks((current) => [...current, ""])}
						>
							<Plus />
							Añadir subtarea
						</Button>
					)}
				</fieldset>

				<InlineError error={create.error} />

				<Button type="submit" disabled={!ready}>
					{create.isPending && <Loader2 className="animate-spin" />}
					Crear solicitud
				</Button>
			</form>

			<section className="space-y-3">
				<h2 className="font-medium">Mis solicitudes</h2>
				<InlineError error={requests.error} />

				{requests.isPending ? (
					<div className="space-y-3">
						<Skeleton className="h-20 w-full" />
						<Skeleton className="h-20 w-full" />
					</div>
				) : list.length === 0 && !requests.error ? (
					<div className="rounded-xl border border-dashed border-border/70 bg-muted/30 p-8 text-center text-sm text-muted-foreground">
						Todavía no hay solicitudes de este sistema.
					</div>
				) : (
					<>
						<ul className="divide-y rounded-xl border">
							{pagination.rows.map((request) => (
								<li key={request.id} className="space-y-1 p-4">
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-medium wrap-break-word">
											{request.title}
										</span>
										<Badge variant={STATUS_VARIANT[request.status]}>
											{TASK_REQUEST_STATUS_LABELS[request.status]}
										</Badge>
										<Badge variant="outline">
											{TASK_PRIORITY_LABELS[request.priority]}
										</Badge>
									</div>
									<p className="text-xs text-muted-foreground">
										{dateFormat.format(new Date(request.createdAt))}
										{request.dueDate &&
											` · Límite ${dateFormat.format(new Date(`${request.dueDate.slice(0, 10)}T00:00`))}`}
										{request.assignees.length > 0 &&
											` · ${request.assignees.join(", ")}`}
										{request.subtasksTotal > 0 &&
											` · ${request.subtasksDone}/${request.subtasksTotal} subtareas`}
									</p>
								</li>
							))}
						</ul>
						<TablePagination pagination={pagination} noun="solicitudes" />
					</>
				)}
			</section>
		</div>
	);
}
