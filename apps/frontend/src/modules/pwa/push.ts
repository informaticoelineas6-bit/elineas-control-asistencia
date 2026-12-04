import { pushSpec } from "@elineas/contracts";
import { apiFetch, apiJson } from "#/lib/api-client.ts";

/**
 * Web Push desde el cliente. El permiso del navegador es de **este dispositivo**;
 * la suscripción se guarda en el servidor ligada a la persona con sesión.
 */

export type PushState =
	| "unsupported" // el navegador no tiene Push (p. ej. iOS sin instalar la app)
	| "unavailable" // el servidor no tiene claves VAPID
	| "denied" // el permiso está bloqueado en el navegador
	| "off"
	| "on";

export const pushSupported = (): boolean =>
	typeof window !== "undefined" &&
	"serviceWorker" in navigator &&
	"PushManager" in window &&
	"Notification" in window;

/** VAPID viaja en base64url; `subscribe` pide un `Uint8Array`. */
function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
	const padded = value
		.padEnd(value.length + ((4 - (value.length % 4)) % 4), "=")
		.replace(/-/g, "+")
		.replace(/_/g, "/");
	const raw = atob(padded);
	const out = new Uint8Array(new ArrayBuffer(raw.length));
	for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
	return out;
}

export async function getPushState(): Promise<PushState> {
	if (!pushSupported()) return "unsupported";
	const { publicKey } = await apiJson(
		pushSpec.publicKey.path,
		pushSpec.publicKey.response,
	);
	if (!publicKey) return "unavailable";
	if (Notification.permission === "denied") return "denied";
	const registration = await navigator.serviceWorker.ready;
	const subscription = await registration.pushManager.getSubscription();
	return subscription && Notification.permission === "granted" ? "on" : "off";
}

/** Pide permiso, suscribe y registra la suscripción en el servidor. */
export async function enablePush(): Promise<PushState> {
	const { publicKey } = await apiJson(
		pushSpec.publicKey.path,
		pushSpec.publicKey.response,
	);
	if (!publicKey) return "unavailable";

	const permission = await Notification.requestPermission();
	if (permission !== "granted")
		return permission === "denied" ? "denied" : "off";

	const registration = await navigator.serviceWorker.ready;
	const subscription =
		(await registration.pushManager.getSubscription()) ??
		(await registration.pushManager.subscribe({
			userVisibleOnly: true,
			applicationServerKey: urlBase64ToUint8Array(publicKey),
		}));

	const json = subscription.toJSON();
	const body = pushSpec.subscribe.body.parse({
		endpoint: json.endpoint,
		keys: json.keys,
	});
	const res = await apiFetch(pushSpec.subscribe.path, {
		method: pushSpec.subscribe.method,
		body: JSON.stringify(body),
	});
	if (!res.ok) throw new Error("No se pudo registrar el dispositivo.");
	return "on";
}

/** Da de baja la suscripción del dispositivo, en el navegador y en el servidor. */
export async function disablePush(): Promise<PushState> {
	const registration = await navigator.serviceWorker.ready;
	const subscription = await registration.pushManager.getSubscription();
	if (subscription) {
		await apiFetch(pushSpec.unsubscribe.path, {
			method: pushSpec.unsubscribe.method,
			body: JSON.stringify({ endpoint: subscription.endpoint }),
		}).catch(() => undefined);
		await subscription.unsubscribe();
	}
	return "off";
}
