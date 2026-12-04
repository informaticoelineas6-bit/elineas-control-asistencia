import { describe, expect, test } from "bun:test";
import {
	OFFLINE_MARK_CLOCK_SKEW_MS,
	OFFLINE_MARK_MAX_AGE_MS,
	resolveMarkInstant,
} from "@elineas/validations";

const received = new Date("2026-03-10T14:00:00.000Z");
const ago = (ms: number) => new Date(received.getTime() - ms).toISOString();

describe("resolveMarkInstant (marcaje diferido)", () => {
	test("sin hora de cliente: el instante es el del servidor (RN-09.11)", () => {
		const result = resolveMarkInstant(received, undefined);
		expect(result).toEqual({ ok: true, at: received, offline: false });
	});

	test("una marca de hace una hora conserva la hora del dispositivo", () => {
		const result = resolveMarkInstant(received, ago(60 * 60 * 1000));
		expect(result.ok && result.offline).toBe(true);
		expect(result.ok && result.at.toISOString()).toBe(ago(60 * 60 * 1000));
	});

	test("justo en el límite de antigüedad se acepta; un milisegundo más, no", () => {
		expect(resolveMarkInstant(received, ago(OFFLINE_MARK_MAX_AGE_MS)).ok).toBe(
			true,
		);
		const late = resolveMarkInstant(received, ago(OFFLINE_MARK_MAX_AGE_MS + 1));
		expect(late.ok).toBe(false);
	});

	test("reloj levemente adelantado: se recorta a la hora de recepción", () => {
		const client = new Date(
			received.getTime() + OFFLINE_MARK_CLOCK_SKEW_MS,
		).toISOString();
		const result = resolveMarkInstant(received, client);
		expect(result.ok && result.at.getTime()).toBe(received.getTime());
	});

	test("reloj muy adelantado: se rechaza, no se marca en el futuro", () => {
		const client = new Date(
			received.getTime() + OFFLINE_MARK_CLOCK_SKEW_MS + 1,
		).toISOString();
		const result = resolveMarkInstant(received, client);
		expect(result.ok).toBe(false);
	});

	test("una fecha que no se puede interpretar se rechaza", () => {
		expect(resolveMarkInstant(received, "no-es-fecha").ok).toBe(false);
	});
});
