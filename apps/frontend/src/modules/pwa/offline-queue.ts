import type { CreateAttendanceMarkInput } from "@elineas/validations";

/**
 * Cola local de marcas sin conexión (PWA), en IndexedDB.
 *
 * La comparten la página y el service worker (`public/sw.js`), que es quien la
 * vacía: por eso el esquema de la base está duplicado allí y **tiene que
 * coincidir** (`elineas-pwa` v1: `marks`, `outcomes`, `meta`).
 *
 * Cada marca lleva el `userId` de quien la hizo: el service worker sólo la envía
 * con la sesión de esa misma persona, de modo que en un terminal compartido la
 * marca de una no se registra a nombre de la siguiente (ver `doFlush`).
 */

const DB_NAME = "elineas-pwa";
const DB_VERSION = 1;

export type QueuedMark = Required<
	Pick<
		CreateAttendanceMarkInput,
		| "markType"
		| "latitude"
		| "longitude"
		| "accuracy"
		| "workLocationId"
		| "clientMarkedAt"
	>
> & {
	clientId: string;
	userId: string;
};

/** Lo que pasó con una marca ya enviada, para enseñárselo a la persona. */
export type MarkOutcome = {
	clientId: string;
	userId: string;
	markType: "IN" | "OUT";
	clientMarkedAt: string;
	accepted: boolean;
	message: string;
	syncedAt: string;
};

const CHANGED_EVENT = "elineas:queue-changed";

function openDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains("marks"))
				db.createObjectStore("marks", { keyPath: "clientId" });
			if (!db.objectStoreNames.contains("outcomes"))
				db.createObjectStore("outcomes", { keyPath: "clientId" });
			if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function run<T>(
	store: "marks" | "outcomes" | "meta",
	mode: IDBTransactionMode,
	fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
	const db = await openDb();
	try {
		return await new Promise<T>((resolve, reject) => {
			const tx = db.transaction(store, mode);
			const request = fn(tx.objectStore(store));
			tx.oncomplete = () => resolve(request.result);
			tx.onerror = () => reject(tx.error);
			tx.onabort = () => reject(tx.error);
		});
	} finally {
		db.close();
	}
}

export const queueSupported = (): boolean =>
	typeof indexedDB !== "undefined" && typeof window !== "undefined";

function notifyChanged() {
	window.dispatchEvent(new Event(CHANGED_EVENT));
}

export async function enqueueMark(mark: QueuedMark): Promise<void> {
	await run("marks", "readwrite", (s) => s.put(mark));
	notifyChanged();
}

export async function listQueuedMarks(userId: string): Promise<QueuedMark[]> {
	const all = await run<QueuedMark[]>("marks", "readonly", (s) => s.getAll());
	return all
		.filter((mark) => mark.userId === userId)
		.sort((a, b) => a.clientMarkedAt.localeCompare(b.clientMarkedAt));
}

export async function listOutcomes(userId: string): Promise<MarkOutcome[]> {
	const all = await run<MarkOutcome[]>("outcomes", "readonly", (s) =>
		s.getAll(),
	);
	return all
		.filter((outcome) => outcome.userId === userId)
		.sort((a, b) => a.clientMarkedAt.localeCompare(b.clientMarkedAt));
}

export async function dismissOutcomes(clientIds: string[]): Promise<void> {
	const db = await openDb();
	try {
		await new Promise<void>((resolve, reject) => {
			const tx = db.transaction("outcomes", "readwrite");
			for (const id of clientIds) tx.objectStore("outcomes").delete(id);
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error);
		});
	} finally {
		db.close();
	}
	notifyChanged();
}

/** Guarda dónde y cómo hablarle a la API desde el service worker. */
export async function saveApiMeta(meta: {
	apiBase: string;
	sessionPath: string;
	createPath: string;
}): Promise<void> {
	await Promise.all([
		run("meta", "readwrite", (s) => s.put(meta.apiBase, "apiBase")),
		run("meta", "readwrite", (s) => s.put(meta.sessionPath, "sessionPath")),
		run("meta", "readwrite", (s) => s.put(meta.createPath, "createPath")),
	]);
}

/**
 * Pide al service worker que vacíe la cola: por Background Sync si el navegador
 * lo tiene (Chromium) —así sale aunque se cierre la app— y, siempre, por mensaje,
 * que es lo que cubre a Safari y Firefox.
 */
export async function requestFlush(): Promise<void> {
	if (!("serviceWorker" in navigator)) return;
	const registration = await navigator.serviceWorker.ready;
	try {
		const sync = (
			registration as ServiceWorkerRegistration & {
				sync?: { register: (tag: string) => Promise<void> };
			}
		).sync;
		await sync?.register("flush-marks");
	} catch {
		// sin Background Sync: el mensaje de abajo es el camino
	}
	registration.active?.postMessage({ type: "FLUSH_MARKS" });
}

/** Avisa de cambios en la cola, vengan de esta pestaña o del service worker. */
export function subscribeQueue(listener: () => void): () => void {
	const onMessage = (event: MessageEvent) => {
		if ((event.data as { type?: string } | null)?.type === "QUEUE_CHANGED")
			listener();
	};
	window.addEventListener(CHANGED_EVENT, listener);
	navigator.serviceWorker?.addEventListener("message", onMessage);
	return () => {
		window.removeEventListener(CHANGED_EVENT, listener);
		navigator.serviceWorker?.removeEventListener("message", onMessage);
	};
}

/**
 * Vacía todo lo local de la cola de **otras** personas y las constancias. Se usa
 * al borrar los datos del dispositivo; las marcas pendientes de la persona que
 * cierra sesión **no** se borran (son marcas reales que aún no llegaron).
 */
export async function clearOutcomesOf(userId: string): Promise<void> {
	const outcomes = await listOutcomes(userId);
	await dismissOutcomes(outcomes.map((outcome) => outcome.clientId));
}
