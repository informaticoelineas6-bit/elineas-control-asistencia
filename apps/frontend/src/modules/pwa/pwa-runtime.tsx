import { attendanceSpec, authSpec } from "@elineas/contracts";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { persistQueryClient } from "@tanstack/react-query-persist-client";
import {
	CircleAlert,
	CircleCheck,
	CloudOff,
	Download,
	RefreshCw,
	X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import { apiUrl } from "#/lib/api-client.ts";
import { sessionQueryOptions } from "#/modules/auth/session.ts";
import {
	dismissOutcomes,
	queueSupported,
	requestFlush,
	saveApiMeta,
} from "#/modules/pwa/offline-queue.ts";
import { useOfflineQueue, useOnline } from "#/modules/pwa/use-offline-queue.ts";

/**
 * Todo lo de la PWA que vive en la página, montado una vez en el layout
 * autenticado:
 *
 * 1. Registra el service worker y avisa cuando hay una versión nueva.
 * 2. Persiste en disco las consultas que hacen falta para **abrir sin red**
 *    (sesión, estado de marcaje, sede) y las limpia al cerrar sesión.
 * 3. Vacía la cola de marcas sin conexión al volver la red.
 * 4. Pinta el estado: "sin conexión", "N marcas pendientes" y el resultado de las
 *    que ya se enviaron.
 */

/** Sólo estas claves se guardan en disco: lo imprescindible para marcar sin red. */
const PERSISTED_ROOTS = new Set(["session", "attendance", "work-locations"]);
export const PERSIST_KEY = "ca:rq-cache";
const PERSIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Borra la copia en disco de las consultas (al cerrar sesión, RN-04.8). */
export function clearPersistedQueries(): void {
	try {
		window.localStorage.removeItem(PERSIST_KEY);
	} catch {
		// sin acceso a localStorage: no hay nada que borrar
	}
}

export function PwaRuntime() {
	const queryClient = useQueryClient();
	const session = useQuery(sessionQueryOptions());
	const online = useOnline();
	const { pending, outcomes } = useOfflineQueue();
	const [updateReady, setUpdateReady] = useState<ServiceWorker | null>(null);

	// 1 — Service worker.
	useEffect(() => {
		if (!("serviceWorker" in navigator)) return;
		let cancelled = false;

		const watch = (registration: ServiceWorkerRegistration) => {
			const check = () => {
				// Una versión instalada que espera, con una página ya controlada: es
				// una actualización (no la primera instalación).
				if (registration.waiting && navigator.serviceWorker.controller) {
					setUpdateReady(registration.waiting);
				}
			};
			check();
			registration.addEventListener("updatefound", () => {
				registration.installing?.addEventListener("statechange", check);
			});
		};

		void navigator.serviceWorker
			.register("/sw.js", { scope: "/" })
			.then((registration) => {
				if (cancelled) return;
				watch(registration);
				// Buscar versión nueva al volver a la app: una PWA instalada puede
				// pasar días sin recargarse.
				const onVisible = () => {
					if (document.visibilityState === "visible")
						void registration.update();
				};
				document.addEventListener("visibilitychange", onVisible);
			})
			.catch((error) =>
				console.error("[pwa] no se pudo registrar el sw:", error),
			);

		let reloaded = false;
		const onControllerChange = () => {
			if (reloaded) return;
			reloaded = true;
			window.location.reload();
		};
		navigator.serviceWorker.addEventListener(
			"controllerchange",
			onControllerChange,
		);
		return () => {
			cancelled = true;
			navigator.serviceWorker.removeEventListener(
				"controllerchange",
				onControllerChange,
			);
		};
	}, []);

	// 2 — Persistencia para abrir sin red.
	useEffect(() => {
		let unsubscribe: (() => void) | undefined;
		try {
			const [stop] = persistQueryClient({
				queryClient,
				persister: createSyncStoragePersister({
					storage: window.localStorage,
					key: PERSIST_KEY,
					throttleTime: 1000,
				}),
				maxAge: PERSIST_MAX_AGE_MS,
				// Si cambia el despliegue, la forma de los datos pudo cambiar.
				buster: "1",
				dehydrateOptions: {
					shouldDehydrateQuery: (query) =>
						query.state.status === "success" &&
						PERSISTED_ROOTS.has(String(query.queryKey[0])),
				},
			});
			unsubscribe = stop;
		} catch {
			// localStorage bloqueado: la app funciona igual, sólo que no abre sin red.
		}
		return () => unsubscribe?.();
	}, [queryClient]);

	// 3 — Dónde y cómo habla el service worker con la API.
	useEffect(() => {
		if (!queueSupported()) return;
		void saveApiMeta({
			apiBase: apiUrl("").replace(/\/$/, ""),
			sessionPath: authSpec.permissions.path,
			createPath: attendanceSpec.create.path,
		}).catch(() => undefined);
	}, []);

	// 4 — Vaciar la cola al abrir y al volver la red.
	const userId = session.data?.user.identityUserId;
	useEffect(() => {
		if (!userId || !online || !queueSupported()) return;
		void requestFlush().catch(() => undefined);
	}, [userId, online]);

	// Lo que se envió cambia el estado de la jornada: refrescar.
	const outcomeCount = outcomes.length;
	useEffect(() => {
		if (outcomeCount > 0) {
			void queryClient.invalidateQueries({ queryKey: ["attendance"] });
		}
	}, [outcomeCount, queryClient]);

	return (
		<>
			{updateReady && (
				<Banner tone="info" icon={<RefreshCw className="size-4" />}>
					<span className="flex-1">
						Hay una versión nueva de la aplicación.
					</span>
					<Button
						size="sm"
						onClick={() => updateReady.postMessage({ type: "SKIP_WAITING" })}
					>
						Actualizar
					</Button>
				</Banner>
			)}

			{(!online || pending.length > 0) && (
				<Banner tone="warning" icon={<CloudOff className="size-4" />}>
					<span className="flex-1">
						{!online ? "Sin conexión. " : ""}
						{pending.length > 0
							? `${pending.length} ${pending.length === 1 ? "marca pendiente" : "marcas pendientes"} de enviar${online ? "…" : ": se enviarán al recuperar la señal."}`
							: "Puedes marcar igualmente: se enviará cuando vuelvas a tener señal."}
					</span>
					{online && pending.length > 0 && (
						<Button
							size="sm"
							variant="outline"
							onClick={() => void requestFlush()}
						>
							Reintentar
						</Button>
					)}
				</Banner>
			)}

			{outcomes.map((outcome) => (
				<Banner
					key={outcome.clientId}
					tone={outcome.accepted ? "success" : "error"}
					icon={
						outcome.accepted ? (
							<CircleCheck className="size-4" />
						) : (
							<CircleAlert className="size-4" />
						)
					}
				>
					<span className="flex-1">
						<strong>
							{outcome.markType === "IN" ? "Entrada" : "Salida"} de las{" "}
							{new Date(outcome.clientMarkedAt).toLocaleTimeString("es-CU", {
								hour: "2-digit",
								minute: "2-digit",
							})}
							:
						</strong>{" "}
						{outcome.message}
					</span>
					<button
						type="button"
						aria-label="Cerrar"
						onClick={() => void dismissOutcomes([outcome.clientId])}
					>
						<X className="size-4" />
					</button>
				</Banner>
			))}
		</>
	);
}

const TONES = {
	info: "border-sky-500/40 bg-sky-500/10",
	warning: "border-amber-500/40 bg-amber-500/10",
	success: "border-emerald-500/40 bg-emerald-500/10",
	error: "border-rose-500/40 bg-rose-500/10",
} as const;

function Banner({
	tone,
	icon,
	children,
}: {
	tone: keyof typeof TONES;
	icon: React.ReactNode;
	children: React.ReactNode;
}) {
	return (
		<output
			className={`mx-4 mt-2 flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${TONES[tone]}`}
		>
			{icon}
			{children}
		</output>
	);
}

/**
 * Botón de instalar. Chromium dispara `beforeinstallprompt`; iOS no, y ahí sólo
 * se puede explicar el camino manual (Compartir → Añadir a pantalla de inicio).
 */
export function InstallAppButton() {
	const [prompt, setPrompt] = useState<
		(Event & { prompt: () => Promise<void> }) | null
	>(null);
	const [installed, setInstalled] = useState(false);
	const [isIos, setIsIos] = useState(false);

	useEffect(() => {
		const standalone =
			window.matchMedia("(display-mode: standalone)").matches ||
			(navigator as Navigator & { standalone?: boolean }).standalone === true;
		setInstalled(standalone);
		setIsIos(/iphone|ipad|ipod/i.test(navigator.userAgent));

		const onPrompt = (event: Event) => {
			event.preventDefault();
			setPrompt(event as Event & { prompt: () => Promise<void> });
		};
		const onInstalled = () => {
			setInstalled(true);
			setPrompt(null);
		};
		window.addEventListener("beforeinstallprompt", onPrompt);
		window.addEventListener("appinstalled", onInstalled);
		return () => {
			window.removeEventListener("beforeinstallprompt", onPrompt);
			window.removeEventListener("appinstalled", onInstalled);
		};
	}, []);

	if (installed) return null;

	if (prompt) {
		return (
			<Button variant="outline" onClick={() => void prompt.prompt()}>
				<Download />
				Instalar la aplicación
			</Button>
		);
	}

	if (isIos) {
		return (
			<p className="text-sm text-muted-foreground">
				Para instalarla: toca <strong>Compartir</strong> y luego{" "}
				<strong>Añadir a pantalla de inicio</strong>. Hace falta instalarla para
				recibir avisos en iPhone.
			</p>
		);
	}

	return null;
}
