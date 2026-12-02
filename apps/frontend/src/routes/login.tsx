import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Clock } from "lucide-react";
import { useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import { defaultRouteFor } from "#/modules/auth/navigation.ts";
import { startGoogleLogin, useLogin } from "#/modules/auth/session.ts";
import { InlineError } from "#/modules/errors/inline-error.tsx";
import { useShell } from "#/modules/shells/use-shell.ts";

/** Errores con los que el backend devuelve al usuario tras el login con Google. */
const GOOGLE_ERRORS: Record<string, string> = {
	ACCOUNT_NOT_FOUND:
		"No hay una cuenta de Elineas con ese correo de Google. Pide el alta al equipo de sistemas.",
	NO_ROLES_IN_SYSTEM:
		"Tu cuenta no tiene un rol asignado en Control de Asistencia.",
	ACCOUNT_DISABLED: "Tu cuenta está desactivada en Control de Asistencia.",
	GOOGLE_ACCESS_DENIED: "Cancelaste el acceso con Google.",
	FLOW_EXPIRED: "El inicio de sesión caducó. Vuelve a intentarlo.",
	STATE_INVALID:
		"La respuesta de inicio de sesión no es válida. Inténtalo de nuevo.",
	IS_UNAVAILABLE:
		"No se pudo contactar con el servidor de identidad. Inténtalo en unos minutos.",
};
const GOOGLE_ERROR_FALLBACK =
	"No se pudo completar el inicio de sesión con Google.";

export const Route = createFileRoute("/login")({
	component: LoginPage,
	validateSearch: (search: Record<string, unknown>): { error?: string } =>
		typeof search.error === "string" ? { error: search.error } : {},
});

/**
 * Vista de inicio de sesión.
 *
 * Manda las credenciales a NUESTRO backend, nunca al Identity Server
 * (RN-00.35). No hay enlace de "crear cuenta": el alta es exclusivamente del IS
 * y esta aplicación no expone ninguna forma de crear cuentas (RN-00.28, §C.7).
 */
function LoginPage() {
	const navigate = useNavigate();
	const login = useLogin();
	const { error: googleError } = Route.useSearch();
	// RN-05.4 — Adónde se entra depende del shell: quien entra desde el teléfono
	// va a *Marcar*, que es lo que ha venido a hacer. El rol todavía no se conoce
	// —la sesión llega con la respuesta—, así que se resuelve con el de la
	// respuesta y el viewport de ahora.
	const shell = useShell(null);
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [googlePending, setGooglePending] = useState(false);
	const [googleFailed, setGoogleFailed] = useState(false);

	const onGoogle = async () => {
		setGooglePending(true);
		setGoogleFailed(false);
		try {
			// Navegación completa hacia el IS → Google; vuelve a /auth/google/callback.
			window.location.assign(await startGoogleLogin());
		} catch {
			setGooglePending(false);
			setGoogleFailed(true);
		}
	};

	const onSubmit = (event: React.FormEvent) => {
		event.preventDefault();
		login.mutate(
			{ email, password },
			{
				onSuccess: (session) => {
					// Perfil sin departamento: entra, pero a la pantalla de cuenta
					// pendiente, no al panel (RN-00.46 / RN-02.3).
					void navigate({
						to: session.profile.isComplete
							? defaultRouteFor(session.effectiveRole, shell)
							: "/pending-account",
					});
				},
			},
		);
	};

	return (
		<main className="relative isolate flex min-h-svh items-center justify-center overflow-hidden p-6">
			<LoginBackground />

			<div className="w-full max-w-sm">
				<div className="mb-8 flex flex-col items-center gap-3 text-center">
					<div className="flex size-11 items-center justify-center rounded-xl bg-white/15 text-white ring-1 ring-white/25 backdrop-blur">
						<Clock className="size-5" />
					</div>
					<div>
						<h1 className="text-xl font-semibold text-white">
							Control de Asistencia
						</h1>
						<p className="text-sm text-white/70">
							Entra con tu cuenta de Elineas
						</p>
					</div>
				</div>

				<form
					onSubmit={onSubmit}
					className="space-y-4 rounded-xl border bg-background/95 p-6 shadow-2xl backdrop-blur-sm"
				>
					<div className="space-y-2">
						<Label htmlFor="email">Correo</Label>
						<Input
							id="email"
							type="email"
							autoComplete="username"
							required
							value={email}
							onChange={(e) => setEmail(e.target.value)}
							placeholder="nombre@mercadoelineas.com"
						/>
					</div>

					<div className="space-y-2">
						<Label htmlFor="password">Contraseña</Label>
						<Input
							id="password"
							type="password"
							autoComplete="current-password"
							required
							value={password}
							onChange={(e) => setPassword(e.target.value)}
						/>
					</div>

					{googleError && !login.error ? (
						<p role="alert" className="text-sm text-destructive">
							{GOOGLE_ERRORS[googleError] ?? GOOGLE_ERROR_FALLBACK}
						</p>
					) : null}
					<InlineError error={login.error} />

					<Button type="submit" className="w-full" disabled={login.isPending}>
						{login.isPending ? "Entrando…" : "Entrar"}
					</Button>

					<div className="flex items-center gap-3 text-xs text-muted-foreground">
						<span className="h-px flex-1 bg-border" />o
						<span className="h-px flex-1 bg-border" />
					</div>

					{googleFailed ? (
						<p role="alert" className="text-sm text-destructive">
							{GOOGLE_ERROR_FALLBACK}
						</p>
					) : null}
					<Button
						type="button"
						variant="outline"
						className="w-full"
						disabled={googlePending}
						onClick={() => void onGoogle()}
					>
						<GoogleIcon />
						{googlePending ? "Redirigiendo…" : "Entrar con Google"}
					</Button>
				</form>

				<p className="mt-6 text-center text-xs text-white/60">
					¿Olvidaste tu contraseña o necesitas una cuenta? Las gestiona el
					equipo de sistemas de Elineas: esta aplicación no crea cuentas ni
					guarda contraseñas.
				</p>
			</div>
		</main>
	);
}

function GoogleIcon() {
	return (
		<svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
			<path
				fill="#4285F4"
				d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z"
			/>
			<path
				fill="#34A853"
				d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
			/>
			<path
				fill="#FBBC05"
				d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84Z"
			/>
			<path
				fill="#EA4335"
				d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z"
			/>
		</svg>
	);
}

/**
 * Fondo del login: degradado en capas, siempre oscuro (no sigue el tema).
 *
 * Las capas se apilan de fondo a frente — base, tinte difuminado, luces
 * radiales, viñeta y grano en `soft-light` — con `zIndex` explícito, porque van
 * dentro de un contenedor `isolate` y el orden de composición es lo que hace
 * legible el formulario que va encima.
 */
function LoginBackground() {
	return (
		<div className="pointer-events-none absolute inset-0" aria-hidden="true">
			<div
				className="absolute inset-0"
				style={{
					zIndex: -5,
					background:
						"linear-gradient(193deg, #ecebed 0%, #b4a7c5 17%, #7154a7 34%, #372f4c 58%, #141318 76%, #030303 100%)",
				}}
			/>
			<div
				className="absolute inset-0"
				style={{
					zIndex: -4,
					backgroundImage:
						"linear-gradient(90deg, rgba(114, 70, 195, 0.30) 0%, transparent 50%), linear-gradient(210deg, rgba(219, 213, 225, 0.20) 0%, transparent 50%)",
					filter: "blur(12px)",
					opacity: 0.28,
				}}
			/>
			<div
				className="absolute inset-0"
				style={{
					zIndex: -3,
					background:
						"radial-gradient(ellipse at 61% 4%, rgba(255,255,255,0.22), transparent 38%), radial-gradient(ellipse at 64% 32%, rgba(114, 70, 195, 0.22), transparent 42%)",
				}}
			/>
			<div
				className="absolute inset-0"
				style={{
					zIndex: -2,
					background:
						"radial-gradient(circle at center, transparent 25%, rgba(0,0,0,0.17) 58%, rgba(0,0,0,0.85) 100%), linear-gradient(to bottom, transparent 45%, rgba(0,0,0,0.76) 100%)",
				}}
			/>
			<div
				className="absolute inset-0 mix-blend-soft-light"
				style={{
					zIndex: -1,
					opacity: 0.17,
					backgroundImage:
						"url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23n)'/%3E%3C/svg%3E\")",
				}}
			/>
		</div>
	);
}
