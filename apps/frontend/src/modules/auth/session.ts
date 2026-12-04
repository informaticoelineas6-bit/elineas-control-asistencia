import { authSpec } from "@elineas/contracts";
import type { LoginInput, Permissions } from "@elineas/validations";
import {
	queryOptions,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { apiError, apiFetch } from "#/lib/api-client";
import { clearCachedWorkLocations } from "#/modules/locations/selection-cache.ts";
import { disablePush, pushSupported } from "#/modules/pwa/push.ts";
import { clearPersistedQueries } from "#/modules/pwa/pwa-runtime.tsx";

export const sessionQueryKey = ["session"] as const;

/**
 * Sesión actual. `null` significa "no hay sesión", no "fallo": el 401 es una
 * respuesta esperada y no debe pintarse como error.
 *
 * La resolución es en cliente a propósito. Las cookies de sesión pertenecen al
 * origen del backend (:3001), así que durante el SSR del frontend (:3004) no
 * están disponibles; el layout muestra un esqueleto hasta que esta consulta
 * responde. Si algún día ambos se sirven bajo el mismo origen, esto puede pasar
 * a un loader (decisión abierta §C.9.1 de la spec 00).
 */
export const sessionQueryOptions = () =>
	queryOptions({
		queryKey: sessionQueryKey,
		queryFn: async (): Promise<Permissions | null> => {
			const res = await apiFetch(authSpec.permissions.path);
			if (res.status === 401) return null;
			if (!res.ok) throw await apiError(res);
			return authSpec.permissions.response.parse(await res.json());
		},
		staleTime: 60_000,
		retry: false,
	});

export function useLogin() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (input: LoginInput): Promise<Permissions> => {
			const res = await apiFetch(authSpec.login.path, {
				method: authSpec.login.method,
				body: JSON.stringify(authSpec.login.body.parse(input)),
			});
			if (!res.ok) throw await apiError(res);
			return authSpec.login.response.parse(await res.json());
		},
		onSuccess: (session) => {
			queryClient.setQueryData(sessionQueryKey, session);
		},
	});
}

/** Respuesta de `POST /api/auth/google/complete`. */
export type GoogleCompleteResult =
	| { ok: true; session: Permissions }
	| { ok: false; code: string };

/**
 * Paso 1 del login con Google: pide al backend la URL del IS (y deja la cookie
 * del flujo PKCE) y devuelve la URL a la que navegar. Igual que
 * elineas-transferencia: el navegador navega a una URL que se le entrega, no se
 * confía en una redirección HTTP a través del proxy `/api`.
 */
export async function startGoogleLogin(): Promise<string> {
	const res = await apiFetch("/api/auth/google/start", { method: "POST" });
	if (!res.ok) throw await apiError(res);
	const body = (await res.json()) as { url: string };
	return body.url;
}

/**
 * Paso 2: canjea lo que el IS dejó en la URL de vuelta. El código es de un solo
 * uso, así que se deduplica por `code`+`state` (React StrictMode monta dos veces
 * en desarrollo y el segundo canje fallaría).
 */
const completions = new Map<string, Promise<GoogleCompleteResult>>();
export function completeGoogleLogin(input: {
	code?: string;
	state?: string;
	error?: string;
}): Promise<GoogleCompleteResult> {
	const key = JSON.stringify(input);
	let pending = completions.get(key);
	if (!pending) {
		pending = (async () => {
			const res = await apiFetch("/api/auth/google/complete", {
				method: "POST",
				body: JSON.stringify(input),
			});
			if (!res.ok) throw await apiError(res);
			const body = (await res.json()) as GoogleCompleteResult;
			return body.ok
				? {
						ok: true,
						session: authSpec.login.response.parse(body.session),
					}
				: body;
		})();
		completions.set(key, pending);
	}
	return pending;
}

export function useLogout() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();

	return useMutation({
		mutationFn: async () => {
			// El dispositivo deja de recibir los avisos de quien cierra sesión. Se hace
			// **antes** del logout porque dar de baja la suscripción exige sesión.
			// Un fallo aquí no puede impedir salir.
			if (pushSupported()) await disablePush().catch(() => undefined);
			// Se ignora el resultado a propósito: aunque el IS no responda, aquí
			// la sesión se termina. El backend limpia sus cookies igualmente.
			await apiFetch(authSpec.logout.path, { method: authSpec.logout.method });
		},
		onSettled: async () => {
			// RN-04.8: al salir no queda estado local por usuario. La sede vive en el
			// perfil, pero su copia en disco (spec 08 RN-08.8) se borra aquí.
			clearCachedWorkLocations();
			// PWA: ni los datos persistidos para abrir sin red ni las páginas cacheadas
			// sobreviven a la sesión. La cola de marcas pendientes **no** se borra: son
			// marcas reales de esa persona que aún no llegaron, y sólo se envían con su
			// sesión.
			clearPersistedQueries();
			void navigator.serviceWorker?.controller?.postMessage({
				type: "CLEAR_CACHES",
			});
			queryClient.setQueryData(sessionQueryKey, null);
			await queryClient.invalidateQueries();
			await navigate({ to: "/login" });
		},
	});
}
