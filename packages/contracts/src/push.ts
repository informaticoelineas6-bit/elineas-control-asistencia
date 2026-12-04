import {
	pushPublicKeySchema,
	pushSubscriptionInputSchema,
	pushUnsubscribeInputSchema,
} from "@elineas/validations";
import { z } from "zod";

/**
 * Contrato de Web Push. Como el de notificaciones, todo va acotado a la sesión:
 * ningún endpoint recibe un `userId`, y **ninguno envía** — los pushes salen sólo
 * de `notify()`, junto a la notificación que los origina.
 */
export const pushSpec = {
	publicKey: {
		method: "GET",
		path: "/api/push/public-key",
		response: pushPublicKeySchema,
	},
	subscribe: {
		method: "POST",
		path: "/api/push/subscriptions",
		body: pushSubscriptionInputSchema,
		response: z.object({ ok: z.literal(true) }),
	},
	unsubscribe: {
		method: "POST",
		path: "/api/push/subscriptions/remove",
		body: pushUnsubscribeInputSchema,
		response: z.object({ ok: z.literal(true) }),
	},
} as const;
