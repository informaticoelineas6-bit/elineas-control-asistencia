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
				"/api/**": { proxy: `${backendInternalUrl}/api/**` },
			},
		}),
		tailwindcss(),
		tanstackStart(),
		viteReact(),
		babel({ presets: [reactCompilerPreset()] }),
	],
});

export default config;
