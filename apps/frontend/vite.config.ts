import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

const backendInternalUrl =
	process.env.BACKEND_INTERNAL_URL ?? "http://backend:3001";

const config = defineConfig({
	resolve: { tsconfigPaths: true },
	plugins: [
		devtools(),
		nitro({
			rollupConfig: { external: [/^@sentry\//] },
			// En producción el backend NO es público: el navegador llama a
			// `/api/*` en el origen del frontend y este servidor lo reenvía por
			// la red interna de compose. Se fija en build-time.
			routeRules: {
				// PWA: el service worker y el manifest nunca deben quedar cacheados por
				// el navegador o un proxy, o una versión nueva tardaría días en llegar.
				"/sw.js": {
					headers: {
						"cache-control": "no-cache, no-store, must-revalidate",
						"service-worker-allowed": "/",
					},
				},
				"/manifest.webmanifest": {
					headers: {
						"content-type": "application/manifest+json",
						"cache-control": "no-cache",
					},
				},
				// `redirect: "manual"`: el proxy usa `fetch`, que por defecto SIGUE
				// las redirecciones. Sin esto, `/api/auth/google/start` (302 hacia
				// el IS/Google) se resolvía en el servidor y el navegador acababa
				// viendo el HTML de Google bajo la URL de la app.
				"/api/**": {
					proxy: {
						to: `${backendInternalUrl}/api/**`,
						fetchOptions: { redirect: "manual" },
					},
				},
			},
		}),
		tailwindcss(),
		tanstackStart(),
		viteReact(),
		babel({ presets: [reactCompilerPreset()] }),
	],
});

export default config;
