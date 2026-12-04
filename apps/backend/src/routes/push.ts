import { pushSpec } from "@elineas/contracts";
import {
	pushSubscriptionInputSchema,
	pushUnsubscribeInputSchema,
} from "@elineas/validations";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "#/db";
import { pushSubscriptions } from "#/db/schema";
import { config } from "#/lib/config.ts";
import { isPushConfigured } from "#/lib/push.ts";
import { validate } from "#/lib/validate.ts";
import { getAuth, requireAuth } from "#/middleware/auth";

/**
 * Suscripciones de Web Push del usuario autenticado. Montado en `/api/push`.
 *
 * Como en las notificaciones, ningún endpoint recibe un `userId`: la
 * suscripción siempre es de quien tiene la sesión. Y no hay ninguno que envíe.
 */
export const push = new Hono();

push.use("*", requireAuth);

push.get("/public-key", (c) =>
	c.json(
		pushSpec.publicKey.response.parse({
			publicKey: isPushConfigured() ? config.vapid.publicKey : null,
		}),
	),
);

push.post(
	"/subscriptions",
	validate("json", pushSubscriptionInputSchema),
	async (c) => {
		const userId = getAuth(c).profile.id;
		const { endpoint, keys } = c.req.valid("json");

		// Upsert por endpoint: el mismo navegador con otra persona cambia de dueña.
		await db
			.insert(pushSubscriptions)
			.values({
				userId,
				endpoint,
				p256dh: keys.p256dh,
				auth: keys.auth,
				userAgent: c.req.header("user-agent")?.slice(0, 300) ?? null,
			})
			.onConflictDoUpdate({
				target: pushSubscriptions.endpoint,
				set: {
					userId,
					p256dh: keys.p256dh,
					auth: keys.auth,
					userAgent: c.req.header("user-agent")?.slice(0, 300) ?? null,
				},
			});

		return c.json(pushSpec.subscribe.response.parse({ ok: true }), 201);
	},
);

push.post(
	"/subscriptions/remove",
	validate("json", pushUnsubscribeInputSchema),
	async (c) => {
		// Con `userId` en el `where`: nadie puede borrar la suscripción de otro.
		await db
			.delete(pushSubscriptions)
			.where(
				and(
					eq(pushSubscriptions.userId, getAuth(c).profile.id),
					eq(pushSubscriptions.endpoint, c.req.valid("json").endpoint),
				),
			);
		return c.json(pushSpec.unsubscribe.response.parse({ ok: true }));
	},
);
