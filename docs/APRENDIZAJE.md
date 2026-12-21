# APRENDIZAJE — lo que aprendo con DentalCare

Modo profesor: SÍ · Lo actualiza el Manager al fusionar cada tarea (R-19).

## Lecciones (una línea por tarea)

| Fecha | Tarea | PR | Lección (1 línea, palabras simples) | Concepto nuevo | Tipo de error (si hubo) | ¿Repetido? |
|---|---|---|---|---|---|---|
| 2026-11-25 | Arranque | — | Guardar dinero en céntimos enteros y aislar proveedores tras conectores evita errores de redondeo y reescrituras futuras | Wrapper / Céntimos enteros | — | — |
| 2026-11-25 | T-01 | #3 | Declarar directamente en `package.json` toda herramienta usada en scripts (como `vite`) evita que el build falle en servidores limpios de CI y Vercel | Dependencia directa vs transitiva (`pnpm`) | Dependencia directa faltante (`vite`) | No |
| 2026-11-25 | T-02 | #7 | Validar el diseño de permisos de base de datos con el Revisor antes de programar evitó 3 huecos de seguridad y dejó el PR en verde al primer intento | Triggers `SECURITY INVOKER` / RLS con `RETURNING` | — (atrapados en prompt) | No |
| 2026-11-26 | T-03 | #10 | En ordenadores compartidos de clínica, cerrar sesión debe incluir respaldo `scope: 'local'` para borrar siempre el token local aunque falle internet en ese instante | `signOut({ scope: 'local' })` / sincronización de refs | Cierre de sesión incompleto ante fallo de red (`B-01`) y carrera en `SIGNED_OUT` (`B-02`) | No |
| 2026-11-26 | T-04 | #13 | Registrar auditoría con un trigger en PostgreSQL y calcular dinero en céntimos enteros (`BigInt`) permite añadir nuevos países (como Venezuela USD/Bs.) sin errores de redondeo ni huecos de trazabilidad | Trigger `AFTER UPDATE` atómico / `BigInt` en céntimos | — | No |
| 2026-11-26 | T-05 | #16 | Archivar pacientes con `deleted_at` (sin borrar filas), mostrar alergias en rojo arriba de todo y guardar la auditoría sin datos personales protege tanto la seguridad clínica como la privacidad | Borrado lógico + transición RLS en PostgreSQL 17 / auditoría sin PII | — | No |
| 2026-11-27 | T-06 | #20 | En PostgreSQL los `CHECK` dejan pasar `NULL`, por eso validar rutas con condiciones estrictamente booleanas y servir archivos desde un bucket privado con URLs firmadas temporales evita fugas clínicas | Lógica trivaluada `NULL` en `CHECK` / Storage privado + `createSignedUrl` | — (atrapado en prompt por Revisor) | No |
| 2026-11-27 | T-06b | #26 | Dar una ventana de 15 min al autor (con fecha forzada por trigger en BD) y verificar qué devolvió `storage.remove()` permite corregir errores sin llamar al admin y sin dejar archivos huérfanos en Storage | Trigger `BEFORE INSERT` anti-spoofing / denegación silenciosa `data: []` / rollback probado en BD | Orden de rollback en `README` (atrapado por Revisor en PR) | No |
| 2026-11-28 | T-07 | #30 | Guardar precios en céntimos enteros (`bigint` + `BigInt`) y exigir archivado puro en el trigger de BD evita errores de redondeo multi-país y bloquea cambios silenciosos de precio al archivar | `BigInt` en céntimos / archivado puro en trigger / índice único parcial (`WHERE deleted_at IS NULL`) | — (B-01 atrapado en prompt por Revisor; 0 en PR) | No |
| 2026-11-28 | T-08 | #35 | Depurar el prompt con el Revisor antes de programar (incluyendo `COALESCE` fail-closed en PostgreSQL 17 y proyección sin `clinical_notes` para recepción) hizo que una tarea grande de 26 archivos pasara CI y revisión al primer intento sin fugas clínicas en auditoría | Predicado fail-closed `COALESCE` / proyección de columnas por rol / auditoría sin texto clínico | — (6 hallazgos atrapados en prompt por Revisor; 0 en PR) | No |
| 2026-11-28 | T-09 | #38 | Aplicar una lista blanca estricta de tipos para mensajes de WhatsApp (`IWhatsAppService` + `wa.me`) y lanzar la pestaña en el gesto de clic del usuario protege la privacidad médica y evita bloqueos en móvil sin gastar nada | Lista blanca por tipos / interfaz intercambiable (`IWhatsAppService`) / deep-link validado | — | No |
| 2026-12-13 | T-09b | #42 | Guardar la tasa del día como entero en millonésimas (`exchange_rate_micros` con `BigInt`), fijar su fecha desde el servidor y separar su auditoría (`clinic.dual_currency_updated`) mantiene exactitud contable sin romper clínicas de 1 moneda ni tests previos | `BigInt` en micros (`10^6`) / degradación segura ante desbordamiento en UI / auditoría dedicada | — (B-01/B-02 atrapados en prompt por Revisor; 0 en PR) | No |
| 2026-12-14 | T-10 | #46 | Congelar moneda, impuesto y tasa desde el servidor, separar funciones `SECURITY DEFINER` de usuarios frente a servidor y probar con test automático también el rollback completo protege tanto las cuentas del presupuesto como la recuperación ante fallos | `SECURITY DEFINER` vs `current_user` / congelamiento fiscal en trigger / test automático de rollback completo (R-12) | Orden de `DROP TABLE` en rollback completo de `README` (atrapado por Revisor en PR) | No |
| 2026-12-16 | T-11 | #49 | Usar `SELECT ... FOR UPDATE` para impedir sobrepagos, pagos inmutables sin `UPDATE`/`DELETE` y anulación `void` en vez de borrado mantiene la trazabilidad contable exacta; además, al cambiar de proyecto en Vercel hay que añadir las variables `VITE_*` y redesplegar | Bloqueo `FOR UPDATE` / libro mayor append-only / anulación `void` / variables `VITE_*` en build | Alerta duplicada y promesa sin `.catch()` en UI (atrapados por Revisor en PR; 0 en SQL) | No |
| 2026-12-21 | T-12 | #53 | Desactivar toda recogida automática en Sentry v11 (`ZERO_PII_DATA_COLLECTION`), aplicar lista blanca estricta de breadcrumbs (sin `ui.click`), ocultar sourcemaps y añadir cabeceras HTTP de seguridad en `vercel.json` permite vigilar errores en producción sin filtrar datos médicos | Lista blanca de breadcrumbs / `dataCollection` en Sentry v11 / `AppErrorBoundary` / cabeceras HTTP de seguridad | — (B-01/B-02 atrapados en prompt por Revisor; 0 en PR) | No |

## Errores que se repiten (candidatos a regla)
- *(Vacío todavía. Cuando el mismo tipo de error aparezca por 2.ª vez, el Manager propondrá aquí una nueva regla `R-20…` siguiendo el manual 01 §11).*

## Mi nivel (lo marco yo una vez por semana)

| Tema | Lo puedo explicar | Lo puedo cambiar con ayuda | Lo hago solo |
|---|---|---|---|
| Ramas, PRs y protección de `main` | [ ] | [ ] | [ ] |
| Variables de entorno y secretos (`.env`) | [ ] | [ ] | [ ] |
| Base de datos multi-tenant (`clinic_id` + RLS) | [ ] | [ ] | [ ] |
| Precios en céntimos enteros e impuestos (`_bps`) | [ ] | [ ] | [ ] |
| Interfaces / wrappers (`IWhatsAppService`) | [ ] | [ ] | [ ] |
| Tests automáticos y CI (`verify`) | [ ] | [ ] | [ ] |
