# La aplicación como PWA

La web se puede **instalar** (móvil y escritorio), **abre sin conexión**, deja **marcar sin
señal** y manda **avisos push**. Todo es mejora progresiva: en un navegador sin soporte, la app
funciona igual que antes.

## Qué hay y dónde está

| Funcionalidad | Dónde |
| --- | --- |
| Instalable, atajos, íconos | `apps/frontend/public/manifest.webmanifest`, `public/icons/`, metas en `routes/__root.tsx` |
| Service worker (caché, push, cola) | `apps/frontend/public/sw.js` (JavaScript plano, sin build) |
| Página sin conexión | `apps/frontend/public/offline.html` |
| Registro, actualizaciones, persistencia, banners | `modules/pwa/pwa-runtime.tsx`, montado en `routes/_authed.tsx` |
| Cola de marcas sin conexión | `modules/pwa/offline-queue.ts` + `modules/pwa/use-offline-queue.ts` |
| Marcaje con cola | `modules/attendance/clock-in-panel.tsx` |
| Push (cliente) | `modules/pwa/push.ts`, `modules/pwa/push-toggle.tsx` |
| Push (servidor) | `apps/backend/src/lib/push.ts`, `routes/push.ts`, tabla `push_subscriptions` |
| Badge del ícono | `modules/notifications/live.tsx` (`setAppBadge`) y el propio `sw.js` |

## Qué se cachea — y qué no

- **Sí:** assets con hash (`/assets/*`), íconos y el HTML de las páginas visitadas (con SSR el
  HTML es genérico: la sesión se resuelve en el cliente, así que no contiene datos de nadie).
- **Nunca:** `/api/*`. El service worker no toca la API.
- **Datos para abrir sin red:** React Query persiste en `localStorage` **sólo** las claves
  `session`, `attendance` y `work-locations` (24 h máximo). Se borran al cerrar sesión
  (`useLogout`), igual que la caché de sede (RN-08.8).

## Marcaje sin conexión

1. Sin red (o si falla el `fetch`), el botón guarda la marca en IndexedDB (`elineas-pwa`) con
   la hora del dispositivo y la pantalla lo dice: *guardada, se validará al enviarse*.
2. Al volver la red, el service worker la envía (Background Sync en Chromium; en Safari y
   Firefox, cuando la página se lo pide al abrir o al detectar `online`). Siempre **en orden**.
3. El servidor aplica `resolveMarkInstant` (RN-09.11, spec 09): ventana de 12 h, nunca en el
   futuro, `source = offline`. Puede **rechazarla** por las reglas de siempre; el resultado se
   enseña en un aviso y no se pierde.
4. Un 5xx o un corte de red deja todo en la cola y reintenta; una respuesta definitiva
   (aceptada, rechazada o 4xx) saca la marca de la cola.

**Terminales compartidos:** cada marca guarda el `userId` de quien la hizo y el service worker
la envía sólo si la sesión activa es esa. Cerrar sesión **no** borra la cola de esa persona.

## Avisos push

- Salen de `notify()` **después del commit**, igual que el aviso en vivo (`queueAfterCommit` en
  `lib/live.ts`). Es best-effort: la notificación ya está en la campana.
- Si la app está abierta y visible, no se muestra aviso del sistema (ya sale el emergente).
- Las suscripciones son por dispositivo. Al cerrar sesión se da de baja la del dispositivo, para
  que no siga recibiendo avisos de quien salió. Una suscripción que el servicio de push da por
  muerta (404/410) se borra al intentar enviar.
- En iPhone sólo funciona con la app **instalada** (iOS 16.4+).

### Activarlo en un entorno

```bash
bunx web-push generate-vapid-keys
```

Pon `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (y opcionalmente `VAPID_SUBJECT`) en
`apps/backend/.env.production`. Sin ellas `GET /api/push/public-key` devuelve `null` y el cliente
no ofrece el botón. **No rotes las claves** sin avisar: invalida todas las suscripciones.

La tabla `push_subscriptions` se crea con `bun run --filter backend db:push` (ver DEPLOY.md).

## Requisitos y límites

- **HTTPS** en producción (service worker, push y geolocalización lo exigen; `localhost` vale).
- Las actualizaciones **no se aplican solas**: aparece un aviso y se recarga al aceptar, para no
  cambiar el código a quien está a mitad de marcar. `sw.js` se sirve con `no-cache`
  (`vite.config.ts`).
- Si cambias `sw.js`, súbele `VERSION`; si cambias el esquema de IndexedDB, **hay que tocar a la
  vez** `offline-queue.ts` y `sw.js` (lo comparten).
- La web **no** puede marcar sola al llegar a la sede (geofencing en segundo plano): la
  ubicación sólo se lee con la app abierta.

## Desarrollo

El service worker también se registra en `bun run dev`. Si una pantalla "no se actualiza",
DevTools → Application → Service Workers → *Unregister* (y *Clear site data*). Para probar la
instalación y el modo sin conexión de verdad, usa el build: `bun run build` y servir
`.output/server/index.mjs`.
