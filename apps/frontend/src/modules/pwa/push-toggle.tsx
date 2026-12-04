import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import {
	disablePush,
	enablePush,
	getPushState,
	type PushState,
	pushSupported,
} from "#/modules/pwa/push.ts";

/**
 * Activar o desactivar los avisos del sistema **en este dispositivo**. Vive en la
 * vista de notificaciones: es donde alguien que quiere enterarse de más cosas
 * mira. No se muestra si el navegador no puede (o el servidor no tiene claves).
 */
export function PushToggle() {
	const queryClient = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const state = useQuery({
		queryKey: ["push-state"],
		queryFn: getPushState,
		enabled: pushSupported(),
		retry: false,
		staleTime: Number.POSITIVE_INFINITY,
	});

	if (!pushSupported() || !state.data) return null;
	const current: PushState = state.data;
	if (current === "unsupported" || current === "unavailable") return null;

	const change = async (action: () => Promise<PushState>) => {
		setBusy(true);
		setError(null);
		try {
			queryClient.setQueryData(["push-state"], await action());
		} catch (e) {
			setError(e instanceof Error ? e.message : "No se pudo cambiar el aviso.");
		} finally {
			setBusy(false);
		}
	};

	if (current === "denied") {
		return (
			<p className="flex items-center gap-2 text-sm text-muted-foreground">
				<BellOff className="size-4" />
				Bloqueaste las notificaciones de este sitio. Actívalas en los ajustes
				del navegador para recibir avisos.
			</p>
		);
	}

	return (
		<div className="space-y-1">
			<Button
				variant="outline"
				disabled={busy}
				onClick={() => void change(current === "on" ? disablePush : enablePush)}
			>
				{busy ? (
					<Loader2 className="animate-spin" />
				) : current === "on" ? (
					<BellOff />
				) : (
					<Bell />
				)}
				{current === "on"
					? "Desactivar avisos en este dispositivo"
					: "Recibir avisos en este dispositivo"}
			</Button>
			{error && (
				<p className="text-sm text-rose-700 dark:text-rose-400">{error}</p>
			)}
		</div>
	);
}
