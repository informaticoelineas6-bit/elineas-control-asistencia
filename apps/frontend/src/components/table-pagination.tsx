import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "#/components/ui/button.tsx";

export const DEFAULT_PAGE_SIZE = 10;

/**
 * Paginación en el cliente de una lista ya cargada.
 *
 * Devuelve sólo las filas de la página actual. Si la lista se acorta (un filtro,
 * un borrado) y la página en la que se estaba deja de existir, vuelve a la última
 * que sí existe en vez de enseñar una tabla vacía.
 *
 * `resetKey` manda a la primera página cuando cambia: se le pasa lo que filtra la
 * lista, porque otro filtro es otra lista y seguir en la página 4 no tiene sentido.
 */
export function usePagination<T>(
	items: readonly T[],
	{
		pageSize = DEFAULT_PAGE_SIZE,
		resetKey,
	}: { pageSize?: number; resetKey?: unknown } = {},
) {
	const [requested, setPage] = useState(1);

	// biome-ignore lint/correctness/useExhaustiveDependencies: resetKey es el disparador
	useEffect(() => setPage(1), [resetKey]);

	const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
	const page = Math.min(requested, pageCount);
	const start = (page - 1) * pageSize;

	return {
		rows: items.slice(start, start + pageSize),
		page,
		pageCount,
		total: items.length,
		from: items.length === 0 ? 0 : start + 1,
		to: Math.min(start + pageSize, items.length),
		setPage,
	};
}

type Pagination = Pick<
	ReturnType<typeof usePagination>,
	"page" | "pageCount" | "total" | "from" | "to" | "setPage"
>;

/** Pie de tabla: «11–20 de 53» y los botones de anterior / siguiente. */
export function TablePagination({
	pagination: { page, pageCount, total, from, to, setPage },
	noun = "resultados",
}: {
	pagination: Pagination;
	noun?: string;
}) {
	// Una sola página no necesita controles.
	if (pageCount <= 1) return null;

	return (
		<div className="flex items-center justify-between gap-3 px-1 pt-3">
			<p className="text-xs text-muted-foreground tabular-nums">
				{from}–{to} de {total} {noun}
			</p>
			<div className="flex items-center gap-2">
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={page <= 1}
					onClick={() => setPage(page - 1)}
				>
					<ChevronLeft />
					Anterior
				</Button>
				<span className="text-xs text-muted-foreground tabular-nums">
					{page} / {pageCount}
				</span>
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={page >= pageCount}
					onClick={() => setPage(page + 1)}
				>
					Siguiente
					<ChevronRight />
				</Button>
			</div>
		</div>
	);
}
