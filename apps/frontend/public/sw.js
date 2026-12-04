/*
 * Service worker de Control de Asistencia (PWA).
 *
 * Qué hace — y qué NO:
 *  - Cachea el "app shell" (assets con hash, íconos, páginas visitadas) para que
 *    la app abra sin red. Con SSR el HTML es genérico (la sesión se resuelve en el
 *    cliente), así que cachear páginas no guarda datos de nadie.
 *  - NUNCA toca `/api/*`: las respuestas de la API son por usuario y no se
 *    cachean aquí (los datos offline los persiste React Query, que se limpia al
 *    cerrar sesión).
 *  - Recibe Web Push y muestra el aviso.
 *  - Vacía la cola de marcas sin conexión (IndexedDB) con Background Sync, o
 *    cuando la página se lo pide (Safari/Firefox no tienen Background Sync).
 *
 * Es JavaScript plano a propósito: vive en /public y se sirve tal cual, sin
 * paso de build ni plugin que acoplar a TanStack Start.
 */

const VERSION = "v1";
const SHELL_CACHE = `shell-${VERSION}`;
const ASSET_CACHE = `assets-${VERSION}`;
const PAGE_CACHE = `pages-${VERSION}`;
const KNOWN_CACHES = [SHELL_CACHE, ASSET_CACHE, PAGE_CACHE];
const MAX_PAGES = 30;
const MAX_ASSETS = 150;

const PRECACHE = [
	"/offline.html",
	"/manifest.webmanifest",
	"/favicon.svg",
	"/icons/icon-192.png",
	"/icons/icon-512.png",
];

self.addEventListener("install", (event) => {
	// Sin `skipWaiting()` automático: la página decide cuándo aplicar la versión
	// nueva (aviso "hay una actualización"), para no cambiar el código bajo los
	// pies de alguien que está a mitad de marcar.
	event.waitUntil(
		caches.open(SHELL_CACHE).then((cache) => cache.addAll(PRECACHE)),
	);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			const names = await caches.keys();
			await Promise.all(
				names
					.filter((name) => !KNOWN_CACHES.includes(name))
					.map((name) => caches.delete(name)),
			);
			await self.clients.claim();
		})(),
	);
});

self.addEventListener("message", (event) => {
	const data = event.data || {};
	if (data.type === "SKIP_WAITING") self.skipWaiting();
	if (data.type === "FLUSH_MARKS") event.waitUntil(flushMarks());
	if (data.type === "CLEAR_CACHES") {
		event.waitUntil(
			Promise.all([caches.delete(PAGE_CACHE), caches.delete(ASSET_CACHE)]),
		);
	}
});

// ── Caché ────────────────────────────────────────────────────────────────────

async function trim(cacheName, max) {
	const cache = await caches.open(cacheName);
	const keys = await cache.keys();
	for (const key of keys.slice(0, Math.max(0, keys.length - max))) {
		await cache.delete(key);
	}
}

self.addEventListener("fetch", (event) => {
	const { request } = event;
	if (request.method !== "GET") return;

	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	// La API, el flujo SSE y el propio sw: siempre a la red.
	if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;

	if (request.mode === "navigate") {
		event.respondWith(networkFirstPage(request));
		return;
	}

	// Assets con hash de Vite/Nitro: inmutables, cache-first.
	if (url.pathname.startsWith("/assets/") || /\.(?:woff2?|png|svg|ico)$/.test(url.pathname)) {
		event.respondWith(cacheFirst(request));
	}
});

async function networkFirstPage(request) {
	const cache = await caches.open(PAGE_CACHE);
	try {
		const response = await fetch(request);
		// Sólo HTML correcto y sin redirección: no se cachea un 302 al login.
		if (response.ok && !response.redirected && (response.headers.get("content-type") || "").includes("text/html")) {
			await cache.put(request, response.clone());
			void trim(PAGE_CACHE, MAX_PAGES);
		}
		return response;
	} catch {
		return (
			(await cache.match(request)) ||
			// Cualquier página de la app sirve de cáscara: el router del cliente
			// resuelve la ruta con lo que haya en la URL.
			(await cache.match("/clock-in")) ||
			(await cache.match("/")) ||
			(await caches.match("/offline.html")) ||
			Response.error()
		);
	}
}

async function cacheFirst(request) {
	const cache = await caches.open(ASSET_CACHE);
	const hit = await cache.match(request);
	if (hit) return hit;
	const response = await fetch(request);
	if (response.ok) {
		await cache.put(request, response.clone());
		void trim(ASSET_CACHE, MAX_ASSETS);
	}
	return response;
}

// ── Web Push ─────────────────────────────────────────────────────────────────

self.addEventListener("push", (event) => {
	let payload = {};
	try {
		payload = event.data ? event.data.json() : {};
	} catch {
		payload = { title: "Control de Asistencia", body: event.data ? event.data.text() : "" };
	}

	event.waitUntil(
		(async () => {
			if (typeof payload.unread === "number" && self.navigator.setAppBadge) {
				try {
					await (payload.unread > 0
						? self.navigator.setAppBadge(payload.unread)
						: self.navigator.clearAppBadge());
				} catch {
					// Badging API no disponible: no es crítico.
				}
			}

			// Si la app está abierta y a la vista, el aviso emergente en vivo ya la
			// informa: no se duplica con una notificación del sistema.
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			if (windows.some((client) => client.visibilityState === "visible")) return;

			await self.registration.showNotification(payload.title || "Control de Asistencia", {
				body: payload.body || "",
				icon: "/icons/icon-192.png",
				badge: "/icons/icon-192.png",
				tag: payload.tag || undefined,
				renotify: !!payload.tag,
				data: { url: payload.url || "/notifications" },
			});
		})(),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const target = new URL(event.notification.data?.url || "/notifications", self.location.origin);
	// Sólo rutas del propio origen: la carga viene del servidor, pero no se
	// navega a un origen ajeno ni aunque llegara así.
	if (target.origin !== self.location.origin) return;

	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			for (const client of windows) {
				if ("focus" in client) {
					await client.focus();
					if ("navigate" in client) await client.navigate(target.href);
					return;
				}
			}
			await self.clients.openWindow(target.href);
		})(),
	);
});

// ── Cola de marcas sin conexión ──────────────────────────────────────────────

const DB_NAME = "elineas-pwa";
const DB_VERSION = 1;

function openDb() {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains("marks")) db.createObjectStore("marks", { keyPath: "clientId" });
			if (!db.objectStoreNames.contains("outcomes")) db.createObjectStore("outcomes", { keyPath: "clientId" });
			if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

function idb(db, store, mode, fn) {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(store, mode);
		const result = fn(tx.objectStore(store));
		tx.oncomplete = () => resolve(result?.result);
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error);
	});
}

let flushing = null;

/** Un solo vaciado a la vez: Background Sync y la página pueden pedirlo a la vez. */
function flushMarks() {
	if (!flushing) {
		flushing = doFlush().finally(() => {
			flushing = null;
		});
	}
	return flushing;
}

async function doFlush() {
	const db = await openDb();
	const marks = (await idb(db, "marks", "readonly", (s) => s.getAll())) || [];
	if (marks.length === 0) return;

	const apiBase = (await idb(db, "meta", "readonly", (s) => s.get("apiBase"))) ?? "";
	const sessionPath = (await idb(db, "meta", "readonly", (s) => s.get("sessionPath"))) || "/api/auth/permissions";
	const createPath = (await idb(db, "meta", "readonly", (s) => s.get("createPath"))) || "/api/attendance/marks";

	// ¿Quién tiene la sesión ahora? Una marca sólo la envía su dueño: si otra
	// persona inició sesión en este dispositivo, la marca de la primera NO se
	// manda con la sesión de la segunda.
	let sessionUser = null;
	try {
		const res = await fetch(apiBase + sessionPath, { credentials: "include" });
		if (res.status === 401) return; // sin sesión: se queda en cola
		if (!res.ok) throw new Error(`sesión: ${res.status}`);
		sessionUser = (await res.json())?.user?.identityUserId ?? null;
	} catch (error) {
		throw error; // sin red: Background Sync reintentará
	}
	if (!sessionUser) return;

	marks.sort((a, b) => a.clientMarkedAt.localeCompare(b.clientMarkedAt));
	let retry = false;

	for (const mark of marks) {
		if (mark.userId !== sessionUser) continue;

		let response;
		try {
			response = await fetch(apiBase + createPath, {
				method: "POST",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					markType: mark.markType,
					latitude: mark.latitude,
					longitude: mark.longitude,
					accuracy: mark.accuracy,
					workLocationId: mark.workLocationId,
					clientMarkedAt: mark.clientMarkedAt,
				}),
			});
		} catch {
			retry = true; // sin red: parar y reintentar, en orden
			break;
		}

		if (response.status === 401 || response.status >= 500) {
			retry = response.status >= 500;
			break;
		}

		let accepted = false;
		let message = "No se pudo registrar la marca.";
		try {
			const body = await response.json();
			if (response.ok) {
				accepted = !!body.accepted;
				message = body.message || message;
			} else if (body?.error) {
				message = body.error;
			}
		} catch {
			// cuerpo no JSON: se queda el mensaje por defecto
		}

		// Cualquier respuesta definitiva (aceptada, rechazada por regla o 4xx)
		// saca la marca de la cola y deja constancia para enseñársela a la persona.
		await idb(db, "outcomes", "readwrite", (s) =>
			s.put({
				clientId: mark.clientId,
				userId: mark.userId,
				markType: mark.markType,
				clientMarkedAt: mark.clientMarkedAt,
				accepted,
				message,
				syncedAt: new Date().toISOString(),
			}),
		);
		await idb(db, "marks", "readwrite", (s) => s.delete(mark.clientId));
	}

	const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
	for (const client of clients) client.postMessage({ type: "QUEUE_CHANGED" });

	if (retry) throw new Error("reintentar");
}

self.addEventListener("sync", (event) => {
	if (event.tag === "flush-marks") event.waitUntil(flushMarks());
});
