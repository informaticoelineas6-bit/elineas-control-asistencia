import { HTTPException } from "hono/http-exception";

/**
 * ¿Manda el Identity Server sobre personas y departamentos?
 *
 * Es un **interruptor de despliegue**, no una constante: apagado (el valor por
 * defecto) este sistema sigue comportándose como antes de la sincronización, y
 * encenderlo es el paso que convierte el directorio central en la única fuente de
 * verdad. Se lee en cada llamada y no al importar para poder apagarlo sin reiniciar
 * pruebas y para que quede claro que es una decisión operativa.
 *
 * Con el interruptor encendido se rechazan, con un 409 que explica dónde hacerlo, las
 * operaciones locales que la sincronización sobrescribiría de todos modos: crear,
 * renombrar y borrar departamentos, asignar departamento o teléfono, y fijar
 * ámbitos adicionales. Lo que es de este sistema (pausa, grupos de descanso,
 * horarios, sueldos, desactivar aquí) sigue funcionando.
 */
export function isDirectoryAuthoritative(): boolean {
	return process.env.DIRECTORY_AUTHORITATIVE === "true";
}

/** Rechaza la operación local si el directorio central es la fuente de verdad. */
export function assertLocallyEditable(what: string): void {
	if (!isDirectoryAuthoritative()) return;
	throw new HTTPException(409, {
		message: `${what} se gestiona en el sistema central (Identity Server). Cámbialo allí y se reflejará aquí en unos minutos.`,
	});
}
