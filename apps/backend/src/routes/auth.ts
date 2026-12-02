import { authSpec } from "@elineas/contracts";
import { getHighestRole } from "@elineas/validations";
import type { Context } from "hono";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { config } from "#/lib/config";
import {
	clearAuthCookies,
	readSessionToken,
	setJwtCookie,
	setSessionCookie,
} from "#/lib/cookies";
import {
	exchangeGoogleCode,
	googleStartUrl,
	IdentityError,
	type SignInResult,
	signIn,
	signOut,
} from "#/lib/identity";
import { getRoles, invalidateRoles } from "#/lib/roles-cache";
import { validate } from "#/lib/validate.ts";
import {
	departmentNameOf,
	enforceGlobalManagerDepartment,
	findOrCreateProfile,
	getManagedDepartmentIds,
	toSessionProfile,
	touchLastConnection,
} from "#/services/profiles";
import { remindMissingRestSchedule } from "#/services/rest-schedules.ts";

export const auth = new Hono();

/**
 * Abre la sesión con lo que devolvió el IS, sea por contraseña o por Google: crea
 * o localiza el perfil, comprueba que esté activo y tenga rol, deja las cookies
 * y devuelve el contexto de autorización. Si algo lo impide lanza
 * `HTTPException` **sin dejar tokens vivos** en el IS (RN-00.38).
 */
async function openSession(c: Context, result: SignInResult) {
	const profile = await findOrCreateProfile(result.user);

	// RN-00.30 + RN-00.38: si el perfil está desactivado no abrimos sesión aquí,
	// y además revocamos en el IS los tokens que acaba de emitir. Si no, cada
	// intento de alguien desactivado dejaría una sesión huérfana viva allí.
	if (!profile.isActive) {
		await signOut(result.sessionToken);
		throw new HTTPException(403, {
			message: "Tu cuenta está desactivada en Control de Asistencia.",
		});
	}

	const roles = await getRoles(result.sessionToken);
	const effectiveRole = roles ? getHighestRole(roles) : null;

	// El IS ya rechaza con 403 a quien no tiene rol (RN-00.33). Esto cubre el
	// caso raro de que autentique y aun así no devuelva ninguno conocido.
	if (!roles || !effectiveRole) {
		await signOut(result.sessionToken);
		throw new HTTPException(403, {
			message: "Tu cuenta no tiene un rol asignado en Control de Asistencia.",
		});
	}

	setSessionCookie(c, result.sessionToken);
	setJwtCookie(c, result.jwt);
	await touchLastConnection(profile.id);

	// RN-03.6, antes de responder: si a este perfil le toca el departamento de los
	// gestores globales, la sesión ya sale con él y no con el anterior.
	const scopedProfile = await enforceGlobalManagerDepartment(profile, roles);

	// RN-10.10 — El recordatorio de descansos sin configurar se evalúa **aquí, en
	// el servidor**, que es una de las dos formas que admite la spec 10 §5. En el
	// legacy vivía en el contexto de notificaciones del frontend (hallazgo H-4), así
	// que sólo existía mientras alguien tuviera la aplicación abierta. La función no
	// lanza: un aviso no puede impedir un inicio de sesión.
	await remindMissingRestSchedule(scopedProfile, effectiveRole);

	return authSpec.login.response.parse({
		user: result.user,
		profile: toSessionProfile(
			scopedProfile,
			await departmentNameOf(scopedProfile.departmentId),
		),
		roles,
		effectiveRole,
		managedDepartmentIds: await getManagedDepartmentIds(scopedProfile),
	});
}

/**
 * Login (spec 04 §4.1). El navegador manda las credenciales aquí, nunca al IS
 * (RN-00.35); este handler es quien recibe y custodia los tokens.
 */
auth.post("/login", validate("json", authSpec.login.body), async (c) => {
	const { email, password } = c.req.valid("json");

	let result: Awaited<ReturnType<typeof signIn>>;
	try {
		result = await signIn(email, password);
	} catch (error) {
		if (error instanceof IdentityError) {
			throw new HTTPException(error.status as 401 | 403 | 502 | 503, {
				message: error.message,
			});
		}
		throw error;
	}

	return c.json(await openSession(c, result));
});

// ── Login con Google (vía el IS) ──────────────────────────────────────────────
// Redirect + PKCE, como el resto de sistemas de Elineas. Todo el flujo lo lleva
// este backend: el verifier y el state viven en una cookie httpOnly y el código
// se canjea aquí, de modo que ni los tokens ni el verifier pasan por JavaScript.

const GOOGLE_FLOW_COOKIE = "ca_google_flow";
const GOOGLE_FLOW_TTL_S = 10 * 60;
// Pantalla del frontend a la que el IS devuelve al navegador.
const GOOGLE_CALLBACK_PATH = "/auth/google/callback";

const base64Url = (bytes: Uint8Array) =>
	Buffer.from(bytes).toString("base64url");

const randomToken = (size: number) =>
	base64Url(crypto.getRandomValues(new Uint8Array(size)));

const googleCookieOptions = {
	httpOnly: true,
	secure: true,
	// Lax basta: la vuelta del IS es una navegación de primer nivel (GET).
	sameSite: "Lax",
	path: "/api/auth/google",
} as const;

/** Lo que devuelve `complete`: la sesión, o el código que la pantalla traduce a texto. */
const googleFailure = (c: Context, code: string) =>
	c.json({ ok: false, code } as const);

/**
 * Paso 1 (como elineas-transferencia): guarda el flujo PKCE en una cookie
 * httpOnly y devuelve la URL del IS a la que el NAVEGADOR navega. No es una
 * redirección HTTP a propósito: el frontend reenvía `/api/*` y un 302 que
 * pasara por ese proxy no llegaría al navegador.
 */
auth.post("/google/start", async (c) => {
	const verifier = randomToken(32);
	const state = randomToken(16);
	const challenge = base64Url(
		new Uint8Array(
			await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
		),
	);

	setCookie(c, GOOGLE_FLOW_COOKIE, JSON.stringify({ verifier, state }), {
		...googleCookieOptions,
		maxAge: GOOGLE_FLOW_TTL_S,
	});

	return c.json({
		url: googleStartUrl({
			redirectTo: new URL(
				GOOGLE_CALLBACK_PATH,
				config.frontendUrl,
			).toString(),
			codeChallenge: challenge,
			state,
		}),
	});
});

/**
 * Paso 2: la pantalla `/auth/google/callback` manda aquí lo que el IS puso en la
 * URL (`code` + `state`, o `error`). Canjea el código, abre la sesión igual que
 * el login con contraseña y devuelve la sesión; ante cualquier fallo, `ok: false`
 * con un código.
 */
auth.post("/google/complete", async (c) => {
	const raw = getCookie(c, GOOGLE_FLOW_COOKIE);
	// De un solo uso, pase lo que pase.
	deleteCookie(c, GOOGLE_FLOW_COOKIE, googleCookieOptions);

	const body = (await c.req.json().catch(() => null)) as {
		code?: unknown;
		state?: unknown;
		error?: unknown;
	} | null;

	// Errores del IS (ACCOUNT_NOT_FOUND, NO_ROLES_IN_SYSTEM, GOOGLE_ACCESS_DENIED…).
	if (typeof body?.error === "string") return googleFailure(c, body.error);

	let flow: { verifier?: string; state?: string } | null = null;
	try {
		flow = raw ? JSON.parse(raw) : null;
	} catch {
		flow = null;
	}
	if (!flow?.verifier || !flow.state) return googleFailure(c, "FLOW_EXPIRED");

	// Anti-CSRF: la vuelta tiene que ser la del inicio que lanzó este navegador.
	if (typeof body?.code !== "string" || body.state !== flow.state) {
		return googleFailure(c, "STATE_INVALID");
	}

	try {
		const result = await exchangeGoogleCode(body.code, flow.verifier);
		return c.json({ ok: true, session: await openSession(c, result) } as const);
	} catch (error) {
		if (error instanceof IdentityError) {
			return googleFailure(
				c,
				error.status === 503 ? "IS_UNAVAILABLE" : "GOOGLE_AUTH_FAILED",
			);
		}
		if (error instanceof HTTPException) {
			return googleFailure(
				c,
				error.status === 403 && error.message.includes("desactivada")
					? "ACCOUNT_DISABLED"
					: "NO_ROLES_IN_SYSTEM",
			);
		}
		throw error;
	}
});

/**
 * Cierre de sesión (RN-00.38): revoca en el IS **y** limpia nuestras cookies.
 * Sin lo primero, la sesión sigue viva allí.
 */
auth.post("/logout", async (c) => {
	const sessionToken = readSessionToken(c);
	if (sessionToken) {
		await signOut(sessionToken);
		invalidateRoles(sessionToken);
	}
	clearAuthCookies(c);
	return c.json({ ok: true } as const);
});
