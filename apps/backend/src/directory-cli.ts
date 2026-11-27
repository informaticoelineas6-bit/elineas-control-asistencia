import { IdentityDirectory } from "#/lib/directory.ts";
import { runDirectorySync } from "#/services/directory-sync.ts";

/**
 * Sincronización con el directorio central desde la línea de órdenes.
 *
 * ```
 * bun run directory:sync             # simulación: no escribe, imprime el informe
 * bun run directory:sync --commit    # aplica
 * ```
 *
 * Igual que `migrate:legacy load`, **simula por defecto**: escribir no puede ser lo
 * que ocurre al teclear la orden sin argumentos. Lee `apps/backend/.env.local`.
 */
const commit = process.argv.includes("--commit");
const result = await runDirectorySync(
	new IdentityDirectory(),
	commit ? "commit" : "dry_run",
);

const line = (text = "") => console.log(text);
line(commit ? "SINCRONIZACIÓN APLICADA" : "SIMULACIÓN (no se escribió nada)");
line(JSON.stringify(result.summary, null, 2));

const d = result.plan.departments;
if (d.conflicts.length) {
	line("\nDepartamentos en conflicto (no se importan):");
	for (const c of d.conflicts) line(`  · ${c.name} → ${c.reason}`);
}
if (d.markDeleted.length) {
	line("\nDepartamentos que ya no están en el IS:");
	for (const x of d.markDeleted) line(`  · ${x.name}`);
}
if (d.localOnly.length) {
	line("\nDepartamentos sólo locales (sin pareja en el IS):");
	for (const x of d.localOnly) line(`  · ${x.name}`);
}
const issues = result.plan.profiles.filter((p) => p.desired.syncIssue);
if (issues.length) {
	line(`\nPersonas que no podrán marcar según el IS: ${issues.length}`);
	for (const p of issues)
		line(`  · ${p.desired.fullName} → ${p.desired.syncIssue}`);
}
process.exit(0);
