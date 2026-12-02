import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CloudDownload, Loader2 } from "lucide-react";
import { Button } from "#/components/ui/button.tsx";
import {
	directoryStatusQueryOptions,
	useSyncDirectory,
} from "#/modules/directory/api.ts";
import { InlineError } from "#/modules/errors/inline-error.tsx";

function ago(iso: string | null): string {
	if (!iso) return "nunca";
	const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
	if (minutes < 1) return "hace un momento";
	if (minutes < 60) return `hace ${minutes} min`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `hace ${hours} h`;
	return `hace ${Math.floor(hours / 24)} d`;
}

/**
 * Estado de la sincronización con el directorio central y su botón.
 *
 * Personas y departamentos vienen del Identity Server; esto es lo que dice cuándo
 * fue la última vez que se pusieron al día y deja forzarlo. No aparece si el
 * servidor no tiene configurada la sincronización: sin ella no hay nada que
 * decir, y la pantalla sigue funcionando como antes.
 */
export function DirectoryBanner({ what }: { what: string }) {
	const status = useQuery(directoryStatusQueryOptions());
	const sync = useSyncDirectory();

	if (!status.data?.configured) return null;
	const { authoritative, stale, lastSuccessAt, pendingProfiles } = status.data;

	return (
		<div
			className={
				stale
					? "flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3"
					: "flex flex-wrap items-center gap-3 rounded-xl border bg-muted/40 p-3"
			}
		>
			{stale ? (
				<AlertTriangle className="size-5 shrink-0 text-amber-600" />
			) : (
				<CloudDownload className="size-5 shrink-0 text-muted-foreground" />
			)}
			<div className="min-w-0 flex-1 text-sm">
				<p className="font-medium">
					{authoritative
						? `${what} se gestionan en el sistema central`
						: `${what} se sincronizan con el sistema central`}
				</p>
				<p className="text-muted-foreground">
					{stale
						? `La copia está desactualizada: la última sincronización buena fue ${ago(lastSuccessAt)}.`
						: `Sincronizado ${ago(lastSuccessAt)}.`}
					{pendingProfiles > 0 &&
						` ${pendingProfiles} ${pendingProfiles === 1 ? "persona no puede" : "personas no pueden"} registrar asistencia porque su ficha no tiene un departamento principal.`}
				</p>
			</div>
			<Button
				size="sm"
				variant="outline"
				disabled={sync.isPending}
				onClick={() => sync.mutate()}
			>
				{sync.isPending ? (
					<Loader2 className="animate-spin" />
				) : (
					<CloudDownload />
				)}
				Sincronizar ahora
			</Button>
			<div className="w-full empty:hidden">
				<InlineError error={sync.error} />
			</div>
		</div>
	);
}
