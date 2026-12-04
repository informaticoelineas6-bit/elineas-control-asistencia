import { z } from "zod";
import { keysetCursorSchema } from "./cursor.ts";

/**
 * Esquemas de notificaciones (spec 14).
 *
 * Sólo el servidor las crea (RN-14.2) y cada usuario ve exclusivamente las
 * suyas (RN-14.1) — ni un `global_manager` ve las de otro.
 */

/**
 * Catálogo de tipos. Como el de auditoría, cerrado y creciendo spec a spec:
 * hoy están los dos que la spec 01 §5.1 pide (pausa y reanudación de
 * departamento). El resto del catálogo de la spec 14 §4 se añade cuando su
 * spec de origen se implemente.
 */
export const notificationTypeSchema = z.enum([
	"department.paused",
	"department.resumed",
	/** Alta a medias: existe la cuenta en el IS pero falta el perfil (RN-02.12). */
	"profile.incomplete",
	/** Tu perfil quedó completo: ya puedes marcar (spec 02 §5.1 paso 2). */
	"profile.department_changed",
	/**
	 * El horario del departamento cambió (spec 07 RN-07.10). Lleva `dedupeKey` por
	 * departamento: dos ajustes seguidos actualizan el mismo aviso en vez de
	 * apilar dos, que es lo que pasa cuando alguien corrige una hora mal puesta.
	 */
	"schedule.changed",
	/**
	 * Tu sede de trabajo se desactivó y con ella tu selección (spec 08 RN-08.6). El
	 * aviso lo genera el servidor al desactivar, no el cliente al descubrirlo: la
	 * persona tiene que enterarse antes de plantarse en la puerta a marcar.
	 */
	"work_location.deactivated",
	/**
	 * No tienes descansos configurados para la semana en curso (spec 10 RN-10.10).
	 * Lleva `dedupeKey` por persona: es un recordatorio, y tres copias del mismo
	 * recordatorio en la campana no recuerdan más, sólo tapan lo demás.
	 *
	 * ⚠️ Hallazgo H-4: en el legacy esta regla vivía en el contexto de
	 * notificaciones del **frontend**, así que sólo se disparaba si la persona
	 * abría la aplicación. Aquí la evalúa el servidor al iniciar sesión.
	 */
	"rest_schedule.missing",
	/**
	 * Vacaciones (spec 11 §5). Tres momentos del flujo, cada uno a su
	 * destinatario: la solicitud avisa al jefe (cuando es localizable, ver
	 * `vacations.ts`), la revisión avisa a quien la pidió, y una cancelación de
	 * lo ya aprobado también — es lo que evita que alguien se presente a
	 * trabajar sin saber que su descanso dejó de existir.
	 */
	"vacation.requested",
	"vacation.reviewed",
	"vacation.cancelled",
	/**
	 * Incidencias de asistencia (spec 12 RN-12.10). Dos momentos: al crear avisa
	 * al jefe —con la misma limitación que las vacaciones, sólo alcanza a quien
	 * gestiona el departamento como responsabilidad adicional (ver
	 * `services/incidents.ts`)— y al revisar avisa a quien la reportó.
	 *
	 * Sin `dedupeKey`: cada incidencia es un hecho distinto aunque coincidan el
	 * día y el tipo, y agrupar dos avisos escondería el segundo.
	 */
	"incident.reported",
	"incident.reviewed",
	/**
	 * Tu ausencia fue clasificada (spec 13 RN-13.7), y con qué efecto en la
	 * nómina (spec 17 RN-17.10).
	 *
	 * ⚠️ **Los dos son huecos del legacy** (punto 76): allí el empleado se
	 * enteraba del descuento en la boleta. Es **un** tipo y no dos porque para
	 * quien lo recibe es un solo hecho —"me clasificaron el día 3 y me
	 * descontaron"—, y partirlo en dos avisos que llegan juntos sólo llena la
	 * campana. Los ajustes **manuales** de la spec 17, que no nacen de una
	 * ausencia, sí tienen el suyo: los dos de aquí abajo.
	 */
	"absence.reviewed",
	/**
	 * Un ajuste **manual** de nómina, aplicado o revertido (spec 17 RN-17.8 y
	 * RN-17.10).
	 *
	 * Son tipos propios y no `absence.reviewed` porque no nacen de una
	 * clasificación: nadie revisó nada, alguien decidió a mano descontar o
	 * bonificar, y el aviso tiene que decir eso. Es la separación que la spec 14
	 * dejaba anotada —"cuando la spec 17 traiga los ajustes manuales, ésos sí
	 * necesitarán su propio tipo"— y ya no es una previsión.
	 *
	 * Sin `dedupeKey`: dos ajustes del mismo mes son dos hechos económicos
	 * distintos, y agrupar el segundo escondería dinero.
	 */
	"payroll_adjustment.applied",
	"payroll_adjustment.reverted",
	/**
	 * Tu reporte mensual terminó, bien o mal (spec 16 RN-16.6).
	 *
	 * Es **un** tipo para los dos desenlaces porque quien lo recibe espera *una*
	 * respuesta a *una* petición; el título dice cuál fue. Lleva `dedupeKey` por
	 * corrida: reintentar no debe apilar avisos de un reporte que sigue siendo el
	 * mismo.
	 */
	"report_run.finished",
]);

export const notificationSchema = z.object({
	id: z.uuid(),
	type: notificationTypeSchema,
	title: z.string(),
	body: z.string(),
	/** A dónde lleva al tocarla. Nulo = puramente informativa. */
	actionUrl: z.string().nullable(),
	/** Nulo = no leída. */
	readAt: z.iso.datetime().nullable(),
	createdAt: z.iso.datetime(),
});

export const listNotificationsQuerySchema = z.object({
	unreadOnly: z.stringbool().default(false),
	limit: z.coerce.number().int().min(1).max(100).default(30),
	/**
	 * §8 — La vista completa pagina. El cursor es el compartido con la bitácora
	 * (`cursor.ts`): las dos listas crecen por el extremo que se lee y se ordenan
	 * igual, así que el problema del `offset` es el mismo.
	 */
	cursor: keysetCursorSchema.optional(),
});

/**
 * Una página de notificaciones.
 *
 * **La lista dejó de devolver un array** cuando la §8 pidió paginación. Podría
 * haberse añadido un segundo endpoint paginado y dejar el primero como estaba,
 * pero serían dos formas de leer lo mismo: la campana se queda con las primeras
 * y la vista completa sigue pidiendo — la misma consulta, no otra.
 *
 * `nextCursor` nulo significa "no hay más", y se calcula pidiendo una fila más
 * de las que se devuelven.
 */
export const notificationPageSchema = z.object({
	notifications: z.array(notificationSchema),
	nextCursor: z.string().nullable(),
});

/**
 * RN-14.4 — Lo que viaja por el flujo de eventos (`GET /notifications/stream`).
 *
 * **Es un aviso, no la notificación.** El servidor manda "algo tuyo cambió" y el
 * cliente vuelve a preguntar; no manda el contenido. Tres razones, y las tres
 * pesan:
 *
 * - **El aislamiento de RN-14.1 no depende del canal.** Lo que el cliente
 *   termina viendo sale siempre de `GET /notifications`, que filtra por la
 *   sesión. Un flujo que empujara contenido sería un segundo camino por el que
 *   pueden escaparse los datos de otro.
 * - **No hay dos fuentes de verdad.** Con contenido empujado habría que
 *   reconciliar lo que llegó por el flujo con lo que devuelve la consulta —el
 *   orden, lo leído, lo deduplicado— y esa reconciliación es donde se pierden
 *   los avisos.
 * - **Un aviso perdido no se nota.** Si la conexión se cae entre dos eventos, el
 *   sondeo de respaldo trae el estado completo de todas formas.
 *
 * `unread` viaja sólo para que la campana pueda pintar el número sin esperar a
 * la consulta; el que manda sigue siendo el del endpoint.
 */
export const notificationEventSchema = z.object({
	type: z.literal("notifications.changed"),
	unread: z.number().int().nonnegative(),
});

export const unreadCountSchema = z.object({
	count: z.number().int().nonnegative(),
});

export type Notification = z.infer<typeof notificationSchema>;
export type NotificationType = z.infer<typeof notificationTypeSchema>;
export type NotificationPage = z.infer<typeof notificationPageSchema>;
export type NotificationEvent = z.infer<typeof notificationEventSchema>;
export type ListNotificationsQuery = z.infer<
	typeof listNotificationsQuerySchema
>;

/**
 * Web Push (PWA). Una suscripción es lo que el navegador entrega al llamar a
 * `pushManager.subscribe`: un endpoint del servicio de push del navegador y las
 * dos claves con las que se cifra la carga.
 *
 * El endpoint se limita a `https:` — es lo único que aceptan los servicios de
 * push reales, y evita que se registre una URL arbitraria a la que el servidor
 * acabaría haciendo peticiones (SSRF).
 */
export const pushSubscriptionInputSchema = z.object({
	endpoint: z
		.url("El endpoint no es una URL válida.")
		.max(2048)
		.refine((value) => value.startsWith("https://"), "Debe ser https."),
	keys: z.object({
		p256dh: z.string().min(1).max(256),
		auth: z.string().min(1).max(256),
	}),
});

export const pushUnsubscribeInputSchema = z.object({
	endpoint: z.url().max(2048),
});

export const pushPublicKeySchema = z.object({
	/** `null` si el servidor no tiene claves VAPID: el push no está disponible. */
	publicKey: z.string().nullable(),
});

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInputSchema>;
