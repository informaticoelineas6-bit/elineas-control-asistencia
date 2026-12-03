import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { defaultRouteFor } from "#/modules/auth/navigation.ts";
import {
	completeGoogleLogin,
	sessionQueryKey,
} from "#/modules/auth/session.ts";
import { useShell } from "#/modules/shells/use-shell.ts";

interface CallbackSearch {
	code?: string;
	state?: string;
	error?: string;
}

/**
 * Destino al que el IS devuelve al usuario tras Google: `?code&state`, o
 * `?error=CODIGO`. Ruta pública (aún no hay sesión). Canjea el código contra
 * nuestro backend —las cookies de sesión son de su origen, por eso es en
 * cliente— y siempre termina en una navegación: al panel si todo fue bien, o al
 * login con el motivo si no.
 */
export const Route = createFileRoute("/auth/google/callback")({
	validateSearch: (search: Record<string, unknown>): CallbackSearch => ({
		code: typeof search.code === "string" ? search.code : undefined,
		state: typeof search.state === "string" ? search.state : undefined,
		error: typeof search.error === "string" ? search.error : undefined,
	}),
	// El código viaja en la query: que no se filtre por Referer a terceros.
	head: () => ({ meta: [{ name: "referrer", content: "no-referrer" }] }),
	component: GoogleCallbackPage,
});

function GoogleCallbackPage() {
	const search = Route.useSearch();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const shell = useShell(null);

	// Una sola vez por visita: el código es de un solo uso.
	// biome-ignore lint/correctness/useExhaustiveDependencies: efecto de una sola ejecución
	useEffect(() => {
		let cancelled = false;
		completeGoogleLogin(search)
			.then((result) => {
				if (cancelled) return;
				if (!result.ok) {
					void navigate({
						to: "/login",
						search: { error: result.code },
						replace: true,
					});
					return;
				}
				queryClient.setQueryData(sessionQueryKey, result.session);
				void navigate({
					to: result.session.profile.isComplete
						? defaultRouteFor(result.session.effectiveRole, shell)
						: "/pending-account",
					replace: true,
				});
			})
			.catch(() => {
				if (cancelled) return;
				void navigate({
					to: "/login",
					search: { error: "GOOGLE_AUTH_FAILED" },
					replace: true,
				});
			});
		return () => {
			cancelled = true;
		};
	}, []);

	return (
		<div className="min-h-svh space-y-4 p-6">
			<Skeleton className="h-8 w-56" />
			<Skeleton className="h-40 w-full max-w-2xl" />
		</div>
	);
}
