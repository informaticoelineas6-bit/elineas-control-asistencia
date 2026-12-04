import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { sessionQueryOptions } from "#/modules/auth/session.ts";
import {
	listOutcomes,
	listQueuedMarks,
	type MarkOutcome,
	type QueuedMark,
	queueSupported,
	subscribeQueue,
} from "#/modules/pwa/offline-queue.ts";

/** ¿Hay red? Reactivo. En el servidor se asume que sí. */
export function useOnline(): boolean {
	return useSyncExternalStore(
		(listener) => {
			window.addEventListener("online", listener);
			window.addEventListener("offline", listener);
			return () => {
				window.removeEventListener("online", listener);
				window.removeEventListener("offline", listener);
			};
		},
		() => navigator.onLine,
		() => true,
	);
}

/** La cola de la persona con sesión: lo pendiente y lo que acaba de resolverse. */
export function useOfflineQueue(): {
	pending: QueuedMark[];
	outcomes: MarkOutcome[];
} {
	const session = useQuery(sessionQueryOptions());
	const userId = session.data?.user.identityUserId;
	const [state, setState] = useState<{
		pending: QueuedMark[];
		outcomes: MarkOutcome[];
	}>({ pending: [], outcomes: [] });

	const refresh = useCallback(async () => {
		if (!userId || !queueSupported()) return;
		try {
			const [pending, outcomes] = await Promise.all([
				listQueuedMarks(userId),
				listOutcomes(userId),
			]);
			setState({ pending, outcomes });
		} catch {
			// IndexedDB no disponible (modo privado de algunos navegadores): sin cola.
		}
	}, [userId]);

	useEffect(() => {
		void refresh();
		return subscribeQueue(() => void refresh());
	}, [refresh]);

	return state;
}
