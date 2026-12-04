import { eq, inArray } from "drizzle-orm";
import { sendNotification, setVapidDetails } from "web-push";
import { db } from "#/db";
import { pushSubscriptions } from "#/db/schema";
import { config } from "#/lib/config.ts";
import { queueAfterCommit } from "#/lib/live.ts";

/**
 * Web Push: la mitad "fuera de la pestaña" de la entrega de notificaciones.
 *
 * Es **best-effort**: la notificación ya está en la base y la campana la
 * mostrará; el push sólo la adelanta al dispositivo. Por eso un fallo aquí se
 * registra y se descarta, y por eso sale **después** del commit (ver
 * `queueAfterCommit`): un push por algo que luego se revirtió sería un aviso de
 * un hecho que no existe.
 *
 * La carga **no lleva datos sensibles más allá del título y el cuerpo que ya
 * ven en la campana** — pero atraviesa el servicio de push del navegador, cifrada
 * de extremo a extremo con las claves de la suscripción.
 */

export type PushPayload = {
	title: string;
	body: string;
	url: string;
	/** Agrupa en el dispositivo: un push con la misma `tag` reemplaza al anterior. */
	tag?: string;
	/** No leídas tras este aviso, para el badge del ícono. */
	unread?: number;
};

export const isPushConfigured = (): boolean =>
	!!config.vapid.publicKey && !!config.vapid.privateKey;

let vapidReady = false;
function ensureVapid(): boolean {
	if (!isPushConfigured()) return false;
	if (!vapidReady) {
		setVapidDetails(
			config.vapid.subject,
			config.vapid.publicKey as string,
			config.vapid.privateKey as string,
		);
		vapidReady = true;
	}
	return true;
}

/** Envía a todas las suscripciones de estas personas. Nunca lanza. */
export async function sendPushTo(
	userIds: readonly string[],
	payload: PushPayload,
	unreadFor?: (userId: string) => Promise<number>,
): Promise<void> {
	if (userIds.length === 0 || !ensureVapid()) return;

	const subs = await db
		.select()
		.from(pushSubscriptions)
		.where(inArray(pushSubscriptions.userId, [...userIds]));

	await Promise.all(
		subs.map(async (sub) => {
			const unread = unreadFor ? await unreadFor(sub.userId) : payload.unread;
			try {
				await sendNotification(
					{
						endpoint: sub.endpoint,
						keys: { p256dh: sub.p256dh, auth: sub.auth },
					},
					JSON.stringify({ ...payload, unread }),
					// Un aviso de asistencia que llega una hora tarde ya no sirve: que el
					// servicio de push lo descarte antes que entregarlo viejo.
					{ TTL: 3600, urgency: "normal" },
				);
			} catch (error) {
				const status = (error as { statusCode?: number }).statusCode;
				if (status === 404 || status === 410) {
					// El navegador ya no existe o revocó el permiso.
					await db
						.delete(pushSubscriptions)
						.where(eq(pushSubscriptions.id, sub.id));
					return;
				}
				console.error(`[push] envío fallido (${status ?? "?"}):`, error);
			}
		}),
	);
}

/**
 * Encola el push para cuando el hecho esté confirmado. La llama `notify()`.
 */
export function queuePush(
	userIds: readonly string[],
	payload: PushPayload,
	unreadFor?: (userId: string) => Promise<number>,
): void {
	if (!isPushConfigured()) return;
	queueAfterCommit(() => {
		void sendPushTo(userIds, payload, unreadFor).catch((error) =>
			console.error("[push] falló:", error),
		);
	});
}
