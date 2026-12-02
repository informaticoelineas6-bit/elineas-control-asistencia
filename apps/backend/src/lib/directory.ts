import { config } from "#/lib/config";

/**
 * Cliente del directorio central: lee personas y departamentos del Identity Server.
 *
 * Es el **único** módulo que llama a esas rutas, igual que `identity.ts` lo es de
 * las de autenticación. Todo lo demás depende de la interfaz `DirectorySource`, no
 * de `fetch`: así la sincronización se prueba con una fuente falsa sin red.
 *
 * ## Qué ofrece el IS y qué no
 *
 * Sólo hay rutas de administración: `GET /api/departments`, `/api/departments/tree`
 * y `GET /api/employees`, con sesión opaca y permisos `departments:read` /
 * `employees:read`. **No hay** filtro por fecha de cambio ni webhooks de personas,
 * así que cada sincronización es una lectura completa (decenas de filas, unas
 * pocas peticiones) y el cambio se detecta comparando contra la copia local.
 *
 * ## Sesión
 *
 * La cuenta de servicio entra con `X-Service-Key` + `systemSlug`; el token de
 * sesión que devuelve es de larga duración y se usa tal cual como Bearer, sin JWT
 * ni renovación. Se reutiliza: `sign-in` está limitado a 10 por minuto. Sólo se
 * vuelve a entrar si una lectura responde 401.
 */

export type DirectoryDepartment = {
	/** Id en el IS. */
	id: string;
	name: string;
	parentId: string | null;
	active: boolean;
};

export type DirectoryMembership = {
	/** Id del departamento en el IS. */
	departmentId: string;
	isHead: boolean;
	slot: "primary" | "secondary" | null;
};

export type DirectoryPerson = {
	/** Id de la cuenta en el IS (`sub` del JWT); nulo si la ficha no tiene cuenta. */
	userId: string | null;
	email: string | null;
	/** Nombre completo de la ficha de empleado. */
	fullName: string;
	phone: string | null;
	/** `active`, `external` o `terminated`. */
	status: string;
	/** Acceso al sistema en el IS. */
	active: boolean;
	/** `false` = cuenta sin ficha de empleado: no hay departamentos que leer. */
	hasEmployeeRecord: boolean;
	memberships: DirectoryMembership[];
};

export type DirectorySnapshot = {
	departments: DirectoryDepartment[];
	people: DirectoryPerson[];
	fetchedAt: Date;
};

export interface DirectorySource {
	fetchSnapshot(): Promise<DirectorySnapshot>;
}

export class DirectoryError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "DirectoryError";
	}
}

type RawDepartment = {
	id: string;
	name: string;
	parentId: string | null;
	active: boolean;
};

type RawEmployee = {
	hasProfile: boolean;
	name: string;
	lastName?: string | null;
	secondLastName?: string | null;
	phoneNumber?: string | null;
	status: string;
	active: boolean;
	userId?: string | null;
	user?: { id: string; email: string; name: string } | null;
	departments?: {
		id: string;
		isHead: boolean;
		slot: "primary" | "secondary" | null;
	}[];
};

const PAGE_SIZE = 100;
/** Red de seguridad: más páginas que esto es un bucle, no una plantilla. */
const MAX_PAGES = 50;

export class IdentityDirectory implements DirectorySource {
	private sessionToken: string | null = null;

	constructor(
		private readonly settings = config.directory,
		private readonly baseUrl = config.authApiUrl,
	) {}

	private url(path: string, query?: Record<string, string | number>): URL {
		const url = new URL(path, this.baseUrl);
		for (const [key, value] of Object.entries(query ?? {})) {
			url.searchParams.set(key, String(value));
		}
		return url;
	}

	private async signIn(): Promise<string> {
		const { serviceEmail, servicePassword, serviceKey, serviceSystemSlug } =
			this.settings;
		if (!serviceEmail || !servicePassword || !serviceKey) {
			throw new DirectoryError(
				500,
				"Faltan IS_SERVICE_EMAIL, IS_SERVICE_PASSWORD o IS_SERVICE_KEY: la sincronización con el directorio central no está configurada.",
			);
		}

		let res: Response;
		try {
			res = await fetch(this.url("/api/auth/sign-in"), {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-Service-Key": serviceKey,
				},
				body: JSON.stringify({
					email: serviceEmail,
					password: servicePassword,
					systemSlug: serviceSystemSlug,
				}),
			});
		} catch (cause) {
			throw new DirectoryError(
				503,
				`No se pudo contactar con el Identity Server: ${String(cause)}`,
			);
		}

		if (!res.ok) {
			throw new DirectoryError(
				res.status,
				`El Identity Server rechazó la cuenta de servicio (HTTP ${res.status}).`,
			);
		}

		const token = res.headers.get("set-auth-token");
		if (!token) {
			throw new DirectoryError(
				502,
				"El Identity Server no devolvió la cabecera set-auth-token.",
			);
		}
		return token;
	}

	/** GET con reintento único tras reautenticar si la sesión caducó. */
	private async get<T>(
		path: string,
		query?: Record<string, string | number>,
	): Promise<T> {
		for (let attempt = 0; attempt < 2; attempt++) {
			this.sessionToken ??= await this.signIn();

			let res: Response;
			try {
				res = await fetch(this.url(path, query), {
					headers: { Authorization: `Bearer ${this.sessionToken}` },
				});
			} catch (cause) {
				throw new DirectoryError(
					503,
					`No se pudo contactar con el Identity Server: ${String(cause)}`,
				);
			}

			if (res.status === 401 && attempt === 0) {
				this.sessionToken = null;
				continue;
			}
			if (!res.ok) {
				throw new DirectoryError(
					res.status,
					`El Identity Server respondió ${res.status} en ${path}.`,
				);
			}
			return (await res.json()) as T;
		}
		throw new DirectoryError(401, "La cuenta de servicio no tiene sesión.");
	}

	private async pages<T>(
		path: string,
		key: string,
		extra: Record<string, string | number> = {},
	): Promise<T[]> {
		const out: T[] = [];
		for (let page = 1; page <= MAX_PAGES; page++) {
			const body = await this.get<
				Record<string, unknown> & { pagination?: { totalPages?: number } }
			>(path, { ...extra, page, limit: PAGE_SIZE });
			out.push(...((body[key] as T[] | undefined) ?? []));
			if (page >= (body.pagination?.totalPages ?? 1)) return out;
		}
		throw new DirectoryError(502, `Demasiadas páginas en ${path}.`);
	}

	async fetchSnapshot(): Promise<DirectorySnapshot> {
		// El árbol trae los 25 de una vez con `parentId`; la lista paginada no hace
		// falta para nada más.
		const tree = await this.get<{ departments: RawDepartment[] }>(
			"/api/departments/tree",
		);
		const employees = await this.pages<RawEmployee>(
			"/api/employees",
			"employees",
		);
		// Sin `status` el IS oculta las bajas. Hacen falta sólo para desactivar a quien
		// tenga cuenta en este sistema.
		const terminated = await this.pages<RawEmployee>(
			"/api/employees",
			"employees",
			{ status: "terminated" },
		);

		const seen = new Set<string>();
		const people: DirectoryPerson[] = [];
		for (const row of [...employees, ...terminated]) {
			const userId = row.user?.id ?? row.userId ?? null;
			// Una persona puede salir en las dos lecturas si cambió de estado entre ambas.
			const key = userId ?? `${row.name}|${row.lastName}|${row.status}`;
			if (seen.has(key)) continue;
			seen.add(key);

			people.push({
				userId,
				email: row.user?.email ?? null,
				fullName: [row.name, row.lastName, row.secondLastName]
					.filter(Boolean)
					.join(" ")
					.trim(),
				phone: row.phoneNumber || null,
				status: row.status,
				active: row.active,
				hasEmployeeRecord: row.hasProfile,
				memberships: (row.departments ?? []).map((d) => ({
					departmentId: d.id,
					isHead: d.isHead,
					slot: d.slot,
				})),
			});
		}

		return {
			departments: tree.departments.map((d) => ({
				id: d.id,
				name: d.name,
				parentId: d.parentId,
				active: d.active,
			})),
			people,
			fetchedAt: new Date(),
		};
	}
}
