# 23 · Sincronización con el directorio central

> **Estado:** implementada en el backend y en las pantallas de Departamentos y Usuarios.
> **Toca:** [01](./01-organizacion-departamentos.md), [02](./02-usuarios-y-perfiles.md),
> [03](./03-roles-y-autorizacion.md), [06](./06-configuracion-global.md).
> **Depende de:** el Identity Server (IS, repositorio `elineas-auth`), que ya guarda empleados,
> departamentos, jerarquía y jefaturas.

## 1. Por qué

Personas y departamentos existían en dos sitios sin ninguna conexión: la ficha de empleado y el
árbol de departamentos del IS, y los `profiles` y `departments` de este sistema. Cada alta, baja o
cambio de departamento había que hacerlo dos veces, y una baja en el IS dejaba al perfil de aquí
activo, contando en reportes y nómina.

## 2. Decisiones

1. **El IS manda; aquí hay una copia de solo lectura**, no lectura en vivo. Los reportes y paneles
   cruzan personas y departamentos en SQL (spec 15 exige un número constante de consultas), el
   marcaje no debe depender de que el IS esté arriba, y los reportes cerrados necesitan el
   departamento de aquel momento.
2. **Sólo se usa lo que el IS ya ofrece**: `GET /api/departments/tree` y `GET /api/employees`
   (sesión opaca + `departments:read`/`employees:read`). Una **cuenta de servicio** con un rol de
   sólo lectura entra con `X-Service-Key` + `systemSlug`, que sustituye al captcha de `sign-in`.
3. **Jerarquía.** El IS es un árbol; un jefe gestiona su departamento **y los que cuelgan de él**
   (revierte la decisión 2 de la spec 01, que los daba por planos). Se guarda el cierre en
   `department_closure`.
4. **Sin departamento en el IS no se marca**: igual que el perfil incompleto de la spec 02, con
   otro texto y otra forma de arreglarlo.
5. **Interruptor de despliegue** `DIRECTORY_AUTHORITATIVE`. Apagado (por defecto) el sistema se
   comporta como antes; encendido, lo que la sincronización sobrescribiría se rechaza con 409.

## 3. Reglas

- **RN-23.1** — Se lee el árbol completo y las fichas de empleado (vigentes y bajas). No hay filtro
  por fecha de cambio en el IS: cada corrida es una lectura completa y sólo se escribe lo que cambió.
- **RN-23.2** — Una persona tiene perfil si tiene **cuenta y ficha** de empleado. Las cuentas sin
  ficha (como la de servicio) se omiten; las fichas sin cuenta no pueden tener perfil (el vínculo es
  `identity_user_id`).
- **RN-23.3** — Departamento principal: uno solo → ese; varios → el de ranura `primary`; varios sin
  principal único → **`principal_ambiguo`**, sin elegir al azar; ninguno → `sin_departamento`. En
  esos casos el perfil queda sin departamento y con `sync_issue`.
- **RN-23.4** — Los departamentos se **vinculan** a los locales por nombre sin distinguir
  mayúsculas (así no se duplican los ya existentes) y se identifican después por
  `identity_department_id`. Un nombre ocupado por otro departamento vinculado es un conflicto y no
  se importa.
- **RN-23.5** — Un departamento que desaparece del IS o se inactiva **no se borra**: se marca
  `source_deleted_at`, porque tiene horarios, marcajes e historial.
- **RN-23.6** — `status = terminated` o `active = false` desactivan el perfil con
  `deactivation_source = sync`. Sólo ese origen se reactiva solo; una baja manual (o anterior a esta
  columna) nunca.
- **RN-23.7** — Nombre, correo, teléfono y estado laboral se sobrescriben desde el IS. Un teléfono
  que el IS tiene con un formato que aquí no se acepta queda nulo y se cuenta en el informe.
- **RN-23.8** — Ámbito de `department_head`: su departamento, los adicionales locales y los
  departamentos de los que es jefe (`is_head`) **con todos sus descendientes**.
- **RN-23.9** — Lo que es de este sistema no se toca: pausa de un departamento, grupos de descanso,
  horarios, calendario, sedes, sueldos, desactivar aquí.
- **RN-23.10** — Todo cambio lo hace «el sistema» (actor nulo) y deja bitácora; cada corrida deja una
  fila en `directory_sync_runs` y una entrada `directory.sync_completed`.
- **RN-23.11** — Sólo una sincronización a la vez (cerrojo en la base). Si el IS falla, la última
  copia sigue sirviendo y la corrida queda como fallida; a la hora sin una buena, el estado marca la
  copia como vieja.
- **RN-23.12** — Con `DIRECTORY_AUTHORITATIVE=true` se rechazan (409, con el motivo): crear,
  renombrar y borrar departamentos, asignar departamento o teléfono a una persona (o cambiar el
  propio teléfono) y fijar ámbitos adicionales.

## 4. Superficie

| Pieza | Dónde |
|---|---|
| Cliente del IS | `lib/directory.ts` |
| Reglas puras | `services/directory-rules.ts` |
| Aplicación, estado y fuente | `services/directory-sync.ts` |
| Interruptor y 409 | `lib/directory-authority.ts` |
| Rutas (`global_manager`) | `GET /api/directory/status`, `POST /api/directory/sync` |
| Trabajo de fondo | `index.ts` (cada `DIRECTORY_SYNC_INTERVAL_MS`, 5 min) |
| Orden de consola | `bun run directory:sync` (simula) · `--commit` (aplica) |
| Interfaz | `modules/directory/*`, banner en Departamentos y Usuarios |

## 5. Variables

`IS_SERVICE_EMAIL`, `IS_SERVICE_PASSWORD`, `IS_SERVICE_KEY`, `IS_SERVICE_SYSTEM_SLUG` (por defecto
`auth`), `DIRECTORY_SYNC_INTERVAL_MS`, `DIRECTORY_STALE_AFTER_MS`, `DIRECTORY_AUTHORITATIVE`.

## 6. Criterios de aceptación

- [ ] `bun run directory:sync` simula sin escribir y su informe cuenta departamentos y personas.
- [ ] Repetir `--commit` no cambia nada.
- [ ] Una baja en el IS desactiva el perfil en la siguiente corrida; una baja manual no se revierte.
- [ ] Un jefe de un departamento padre alcanza a los hijos; el jefe de un hijo no alcanza al padre.
- [ ] Persona con varios departamentos sin principal: no puede marcar y aparece como pendiente.
- [ ] Con `DIRECTORY_AUTHORITATIVE=true` las operaciones de RN-23.12 responden 409 y las de RN-23.9
      siguen funcionando.
- [ ] Con el IS caído, el marcaje funciona y el estado marca la copia como vieja pasada una hora.

## 7. Pendiente

- La **clave de servicio** y la cuenta de lectura hay que crearlas en el IS de **producción**.
- La pantalla de pendientes no muestra todavía el motivo concreto (`sync_issue`) por persona.
- Un webhook del IS para cambios en empleados y departamentos acortaría el retraso de 5 minutos;
  hoy no existe en el IS.
- «Mi perfil» sigue mostrando el campo de teléfono editable; con el interruptor encendido responde 409.
