/**
 * Configuración del backend. Todo lo del Identity Server se lee de aquí y de
 * ningún otro sitio: el `systemSlug` en particular no se escribe a mano en
 * varios lugares (RN-00.31).
 */

function required(name: string): string {
	const value = process.env[name];
	if (!value) {
		throw new Error(
			`Falta la variable de entorno ${name}. Ver apps/backend/.env.local.example`,
		);
	}
	return value;
}

export const config = {
	/** URL base del Identity Server, p. ej. https://auth.elineas.com */
	authApiUrl: required("AUTH_API_URL"),
	/** Slug con el que este sistema está registrado en el IS (RN-00.31). */
	systemSlug: process.env.SYSTEM_SLUG ?? "control-asistencia",
	frontendUrl: process.env.FRONTEND_URL ?? "http://localhost:3004",
	/**
	 * Origen público desde el que el navegador llega a `/api/*`: es donde el IS
	 * devuelve al usuario tras Google y donde quedan las cookies. En producción es
	 * el del frontend (que reenvía `/api`); en local, con backend aparte, el del
	 * backend (p. ej. http://localhost:3001). Su origen debe estar en
	 * `GOOGLE_REDIRECT_ORIGINS` del IS.
	 */
	publicApiUrl:
		process.env.PUBLIC_API_URL ??
		process.env.FRONTEND_URL ??
		"http://localhost:3004",
	port: Number(process.env.PORT ?? 3001),
	/**
	 * TTL de la caché de roles (RN-00.41). Es lo que tarda en aplicarse aquí un
	 * cambio de rol hecho en la consola del IS. **Decisión abierta** en la spec;
	 * arrancamos con los 5 minutos que propone.
	 */
	rolesCacheTtlMs: Number(process.env.ROLES_CACHE_TTL_MS ?? 5 * 60 * 1000),
	/**
	 * Cuánto se siguen sirviendo roles ya cacheados si el IS no responde
	 * (RN-00.42). La spec deja la decisión abierta y se inclina por seguir
	 * sirviendo con un límite: en planta la gente tiene que poder fichar.
	 */
	rolesStaleGraceMs: Number(process.env.ROLES_STALE_GRACE_MS ?? 60 * 60 * 1000),
	isProduction: process.env.NODE_ENV === "production",
	/**
	 * Web Push (PWA). Claves VAPID: `bunx web-push generate-vapid-keys`. Sin ellas
	 * el push queda desactivado —`GET /api/push/public-key` devuelve `null` y el
	 * cliente no ofrece el aviso— y todo lo demás funciona igual. La clave pública
	 * se queda aquí y no en el frontend para no fijarla en el bundle: rotarla no
	 * exige reconstruir la imagen del cliente.
	 */
	vapid: {
		publicKey: process.env.VAPID_PUBLIC_KEY || null,
		privateKey: process.env.VAPID_PRIVATE_KEY || null,
		subject: process.env.VAPID_SUBJECT ?? "mailto:soporte@elineas.com",
	},
	/**
	 * Dónde viven los artefactos de la reportería (spec 16 RN-16.5).
	 *
	 * "Almacenamiento privado" significa exactamente eso: un directorio que el
	 * servidor no publica. En el legacy era un bucket de Supabase, que con la
	 * spec 00 ya no existe; aquí es un volumen del contenedor, y la descarga pasa
	 * siempre por un endpoint que comprueba ámbito y firma.
	 */
	reportsDir: process.env.REPORTS_DIR ?? "./data/reports",
	/**
	 * Con qué se firman los enlaces de descarga (RN-16.5: temporal y no
	 * adivinable).
	 *
	 * Sin la variable se usa un secreto **aleatorio por proceso**: los enlaces
	 * siguen siendo seguros, sólo dejan de valer al reiniciar. Eso es preferible
	 * a un valor por defecto compartido, que sería un secreto conocido. En
	 * producción conviene fijarla para que un despliegue no invalide los enlaces
	 * que alguien acaba de recibir.
	 */
	reportDownloadSecret:
		process.env.REPORT_DOWNLOAD_SECRET ?? crypto.randomUUID(),
	/**
	 * RN-16.8 — Una corrida `running` que pase de aquí se marca `failed`. Sin
	 * esto, una colgada bloquea RN-16.7 para siempre: no se podría volver a
	 * encolar ese reporte nunca.
	 */
	reportRunTimeoutMs: Number(
		process.env.REPORT_RUN_TIMEOUT_MS ?? 15 * 60 * 1000,
	),
	/**
	 * Directorio central (Identity Server): de dónde salen personas y departamentos.
	 *
	 * Es una **cuenta de servicio** del IS con un rol de sólo lectura
	 * (`employees:read`, `departments:read`). Entra con la clave de servicio del
	 * sistema, que sustituye al captcha en `sign-in`. Si faltan las credenciales la
	 * sincronización simplemente no está disponible: no impide arrancar.
	 */
	directory: {
		serviceEmail: process.env.IS_SERVICE_EMAIL,
		servicePassword: process.env.IS_SERVICE_PASSWORD,
		serviceKey: process.env.IS_SERVICE_KEY,
		/** Sistema del IS contra el que se valida la clave de servicio. */
		serviceSystemSlug: process.env.IS_SERVICE_SYSTEM_SLUG ?? "auth",
		syncIntervalMs: Number(
			process.env.DIRECTORY_SYNC_INTERVAL_MS ?? 5 * 60 * 1000,
		),
		/** Pasado este tiempo sin una sincronización buena, la copia se considera vieja. */
		staleAfterMs: Number(
			process.env.DIRECTORY_STALE_AFTER_MS ?? 60 * 60 * 1000,
		),
	},
} as const;
