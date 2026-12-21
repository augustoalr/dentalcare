# Guía de Despliegue, Monitorización y Rollback — DentalCare

Última actualización: 2026-12-21 · Nivel de riesgo actual: **3** (desarrollo y validación piloto con datos **100% sintéticos**; sube a **Nivel 4** obligatorio antes de admitir pacientes reales).

Esta guía explica de forma clara cómo se despliega DentalCare, qué variables necesita cada entorno, cuáles son los límites reales de los planes gratuitos, cómo activar Sentry sin enviar nunca datos personales ni clínicos, cómo se protegen los backups y cómo deshacer un cambio (rollback) en menos de 1 minuto si algo sale mal.

---

## 1. Arquitectura de despliegue y entornos

DentalCare separa el frontend estático (React 19 + Vite + PWA) del backend gestionado (Supabase: PostgreSQL 17 + Auth + RLS + Storage privado) y del control de calidad (GitHub Actions + Sentry):

```mermaid
flowchart LR
    DEV[Rama t-XX / Pull Request] --> CI[GitHub Actions: verify]
    CI --> PRV[Vercel Preview por PR]
    PRV -->|Merge squash tras PASÓ de Augusto| MAIN[Rama main]
    MAIN --> PROD[Vercel Producción + dominio Hostinger]
    PRV -. RLS estricto .-> SB[(Supabase dentalcare-dev\nSolo datos sintéticos)]
    PROD -. errores sin PII .-> SEN[Sentry Free\nFiltro anti-PII activo]
```

| Entorno | Rama / Origen | Dónde corre | Base de datos | Datos permitidos |
|---|---|---|---|---|
| **Local (`local`)** | Tu ordenador (`pnpm dev`) | `localhost:5173` | PGlite embebido (tests `pnpm db:verify`) o `dentalcare-dev` vía `.env.local` | **100% sintéticos** |
| **Preview (`preview`)** | Cada Pull Request | Vercel (`augustoalrs-projects/dentalcare`) | `dentalcare-dev` en Supabase | **100% sintéticos** |
| **Producción piloto (`production`)** | Rama `main` protegida | Vercel (`augustoalrs-projects/dentalcare`) + dominio futuro en Hostinger | `dentalcare-dev` (solo mientras siga Nivel 3) | **100% sintéticos** hasta completar auditoría de Nivel 4 |

> **Separación obligatoria antes de Nivel 4 (pacientes reales):** antes de introducir un solo paciente real de la clínica, se deberá crear un proyecto Supabase de producción **totalmente separado** (`dentalcare-prod`, en plan Supabase Pro), distinto de `dentalcare-dev`, y completar la auditoría de seguridad y privacidad (`T-14`).

---

## 2. Matriz completa de variables de entorno

> **Regla crítica de seguridad (R-11):** nunca subas archivos `.env` o `.env.local` a git, y **JAMÁS** pongas `SUPABASE_SERVICE_ROLE_KEY` ni `SUPABASE_DB_URL` con prefijo `VITE_` ni en el código del navegador.

| Variable | Visibilidad | Para qué sirve | Dónde se configura | Entornos |
|---|---|---|---|---|
| `VITE_SUPABASE_URL` | **Pública** (llega al navegador) | URL del proyecto Supabase | Vercel (`Environment Variables`) y `.env.local` | `local`, `preview`, `production` |
| `VITE_SUPABASE_ANON_KEY` | **Pública** (protegida por RLS en BD) | Clave anónima cliente de Supabase | Vercel (`Environment Variables`) y `.env.local` | `local`, `preview`, `production` |
| `VITE_SENTRY_DSN` | **Pública** (solo dirección de envío de errores) | Endpoint HTTPS de Sentry para errores sanitizados (si está vacía o malformada, la app arranca en modo no-op seguro) | Vercel (`Environment Variables`) y `.env.local` | `preview`, `production` (opcional en `local`) |
| `VITE_APP_ENV` | **Pública** | Etiqueta de entorno (`local`, `preview` o `production`) para distinguir alertas en Sentry | Vercel (`preview` para Preview, `production` para Production) y `.env.local` (`local`) | `local`, `preview`, `production` |
| `SUPABASE_SERVICE_ROLE_KEY` | **PRIVADA (solo servidor)** | Tareas administrativas en servidor / Edge Functions. **Salta RLS: nunca en frontend ni `VITE_*`** | Solo paneles de Supabase / GitHub Secrets | `preview`, `production` (solo servidor) |
| `SUPABASE_DB_URL` | **PRIVADA (solo CI / servidor)** | Conexión PostgreSQL para `pnpm db:verify` y migraciones automatizadas | GitHub Actions (servicio efímero `postgres:17` en CI) / GitHub Secrets | `CI` / migraciones |

### Aviso importante sobre Vite y Vercel
Vite incrusta las variables `VITE_*` en el código compilado **durante el build**, no al abrir la página. Por eso, **cada vez que cambies o añadas una variable `VITE_*` en Vercel, debes lanzar un Redeploy** (en Vercel: *Deployments → menú `···` → Redeploy*) para que el cambio surta efecto.

### Cabeceras HTTP de seguridad y sourcemaps
- `vercel.json` aplica de forma global en todas las rutas (`/(.*)`) el rewrite SPA (`/index.html`) y 4 cabeceras de endurecimiento del navegador:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `vite.config.ts` fija explícitamente `build: { sourcemap: false }` para no publicar mapas de código fuente (`.map`) en `dist/` ni en Vercel.

---

## 3. Límites reales de planes gratuitos y umbrales de alerta

| Servicio | Plan actual | Límites clave del plan gratis | Riesgo / Umbral de alerta | Cuándo subir de plan |
|---|---|---|---|---|
| **Vercel** | Hobby (0 USD/mes) | 100 GB transferencia/mes, builds ilimitados de preview por PR, sin SLA empresarial | Uso comercial continuo o necesidad de equipo multi-usuario | Al pasar a uso comercial estable (Pro) |
| **Supabase** | Free (0 USD/mes) | **500 MB** base de datos, **1 GB** Storage privado (`patient-files`), **50.000 MAU** en Auth, **pausa automática tras 7 días sin actividad**, sin PITR ni backups diarios descargables | **Alerta al 70%** de BD (350 MB) o Storage (700 MB); riesgo de pausa si nadie entra en 7 días | **Obligatorio subir a Supabase Pro ANTES de Nivel 4 (pacientes reales)** por backups diarios automáticos, PITR y cero pausas |
| **Sentry** | Developer Free (0 USD/mes) | **5.000 errores/mes**, 1 usuario, retención 30 días. Session Replay y Tracing **desactivados en código** (`tracesSampleRate: 0`) | Alerta si se superan 3.500 eventos/mes (posible bucle de errores en cliente) | Solo si crece el volumen de clínicas en producción |
| **GitHub Actions** | Free (0 USD/mes) | 2.000 min/mes en repos privados (ilimitado en públicos) | Alerta si el check `verify` se acerca a 1.500 min/mes | No requerido en MVP |
| **Hostinger** | Dominio propio | Gestión DNS del dominio principal (registros `A` / `CNAME` hacia Vercel) | Verificar renovación anual y HTTPS automático en Vercel | Renovación anual estándar |

---

## 4. Estrategia de backups

### Hoy — Nivel de riesgo 3 (datos 100% sintéticos)
- **Esquema 100% reproducible por código:** toda la estructura de PostgreSQL, triggers, RLS y Storage vive en `supabase/migrations/` (10 migraciones idempotentes probadas en cada PR).
- **Datos desechables/sintéticos:** los pacientes, citas, fotos y facturas de prueba en `dentalcare-dev` son ficticios y se pueden reconstruir sin impacto clínico ni legal.
- **Buena práctica en pruebas:** antes de aplicar cambios manuales destructivos en `dentalcare-dev`, exportar un dump puntual si se quieren conservar datos sintéticos de demostración.

### Obligatorio antes de Nivel 4 (pacientes reales)
1. Activar **Supabase Pro** en el proyecto separado `dentalcare-prod` con **backups diarios automáticos cifrados** y **Point-in-Time Recovery (PITR)**.
2. Ejecutar y documentar al menos una **prueba real de restauración** (restaurar backup a un proyecto temporal y verificar integridad de pacientes, citas, presupuestos, facturas, pagos y `audit_log`) antes de abrir la clínica con pacientes reales.
3. Definir retención legal de copias de seguridad y acceso con **2FA obligatorio** en Supabase, Vercel, GitHub, Sentry y Hostinger.

---

## 5. Configuración de Sentry paso a paso (Plan Gratis, Cero PII)

DentalCare ya trae instalado el wrapper privado (`src/services/monitoring/errorMonitoringService.ts`) y el filtro puro anti-PII (`src/domain/errorSanitizer.ts`). Mientras `VITE_SENTRY_DSN` esté vacía, la app funciona en modo seguro no-op sin enviar nada.

### Garantías activas en código (verificadas por tests automáticos en cada PR)
- Único archivo autorizado a importar `@sentry/browser`: `src/services/monitoring/errorMonitoringService.ts`.
- En `@sentry/browser` v11+ (donde `sendDefaultPii` fue sustituido por `dataCollection` con valores por defecto activos), se desactiva explícitamente **toda** recogida por defecto (`dataCollection`: `userInfo: false`, `cookies: false`, `httpHeaders: false`, `httpBodies: []`, `urlQueryParams: false`, `databaseQueryData: false`, `stackFrameVariables: false`, `frameContextLines: 0`, `graphQL`/`genAI`/`mcp`/`queues` en `false`), además de `enhanceFetchErrorMessages: false`, `tracesSampleRate: 0`, sin `setUser`, sin `replayIntegration` y sin `feedbackIntegration`.
- **Lista blanca estricta de breadcrumbs:** solo se conservan `navigation`, `fetch`, `xhr` y `http` sanitizados; se descartan **todos** los `ui.*` (incluidos `ui.click`, `ui.input`, `ui.keydown`) y `console`.
- **Redacción automática antes de salir del navegador:** correos, teléfonos, JWTs, cabeceras `Bearer`, cadenas `postgres(ql)://`, URLs `wa.me`/`api.whatsapp.com`, rutas `/storage/v1/object/...` (firmadas o directas), filtros PostgREST, UUIDs en rutas (`/patients/:id`), `user`, `request.cookies`/`headers`/`data`/`query_string`, `logentry`, marcos de stacktrace y todas las claves sensibles del dominio (`medicalAlerts`, `clinicalNotes`, `void_reason`, `patientFullName`, `clinicName`, `storage_path`, etc.).
- `AppErrorBoundary` captura caídas inesperadas de React mostrando una pantalla amigable en EN/ES (sin stack traces ni datos internos) y envía solo el error sanitizado.

### Pasos para activar Sentry (los realiza Augusto en su cuenta)
1. Crea una cuenta gratuita en [sentry.io](https://sentry.io) (plan **Developer — Free**) y activa **2FA**.
2. Crea un proyecto nuevo eligiendo la plataforma **Browser JavaScript** (no hace falta el plugin de React ni Session Replay) y ponle el nombre `dentalcare-web`.
3. Ve a **Project Settings → Client Keys (DSN)** y copia el valor **DSN** (tiene el formato `https://<clave>@o<org>.ingest.sentry.io/<proyecto>`).
4. En **Project Settings → Security & Privacy**, confirma que:
   - **Data Scrubber** está **activado (ON)**.
   - **Prevent Storing of IP Addresses** está **activado (ON)**.
   - **Send Default PII** permanece **desactivado (OFF)**.
5. En **Vercel → `augustoalrs-projects/dentalcare` → Settings → Environment Variables**, añade:
   - `VITE_SENTRY_DSN` = el DSN copiado (para **Preview** y **Production**).
   - `VITE_APP_ENV` = `preview` (solo **Preview**) y `VITE_APP_ENV` = `production` (solo **Production**).
6. Lanza un **Redeploy** en Vercel para que Vite incorpore las nuevas variables en el bundle.
7. Verifica en Sentry que los eventos llegan con `environment` (`preview` o `production`), tags no-PII (`role`, `locale`) y **cero** nombres, correos, teléfonos, alertas médicas ni rutas de archivos de pacientes.

---

## 6. Procedimiento estándar de despliegue

Todo cambio que llega a `main` sigue este flujo obligatorio (sin excepciones ni push directo a `main`):

1. **Rama y Pull Request:** el Coder trabaja en una rama `t-XX-descripcion` y abre PR contra `main`.
2. **CI obligatorio (`verify`):** GitHub Actions ejecuta automáticamente:
   - Control de secretos (cero `.env*` en git) y archivos de gobernanza (incluido `docs/DEPLOY.md`).
   - `pnpm lint` (ESLint) + `pnpm typecheck` (TypeScript estricto).
   - `pnpm test` (Vitest: dominio, seguridad, anti-PII, flujos UI, paridad i18n).
   - `pnpm db:verify` (PostgreSQL 17 real: 10 suites de migración/RLS + 6 pruebas de rollback).
   - `pnpm build` (compilación de producción sin sourcemaps).
3. **Revisor independiente (`[DELICADA]`):** obligatorio antes y después en tareas de BD, RLS, Auth, Storage, dinero o seguridad (regla R-02).
4. **Migraciones y Advisors (si aplica):** aplicar la nueva migración SQL en `dentalcare-dev` y comprobar Supabase Security/Performance Advisors sin alertas críticas.
5. **Preview en Vercel + prueba funcional de Augusto:** Vercel despliega automáticamente una URL de preview del PR. En Nivel de riesgo 3–4, Augusto valida lo visible en esa URL (`PASÓ` / `FALLÓ`) antes del merge (regla R-18).
6. **Merge controlado:** con checklist publicado en GitHub, Revisor `APROBADO`, CI en verde y `PASÓ` de Augusto, el Manager hace `gh pr merge N --squash --match-head-commit <sha> --delete-branch` (regla R-05).
7. **Despliegue automático de `main`:** Vercel compila y publica `main` automáticamente y actualiza `docs/ESTADO.md` y `docs/APRENDIZAJE.md`.

---

## 7. Procedimiento paso a paso de Rollback (Frontend + Base de Datos)

Si tras publicar un cambio aparece un fallo grave, se ejecuta el rollback siguiendo estas dos capas:

### 7.1 Rollback de Frontend en Vercel

#### Opción A — Instant Rollback en el panel de Vercel (< 1 minuto, recomendada ante emergencia)
1. Abre **Vercel → Proyecto `dentalcare` → pestaña `Deployments`**.
2. Localiza el último deployment marcado como **`READY`** anterior al fallo (comprueba su hash de commit y mensaje).
3. Abre el menú **`···`** a la derecha de ese deployment y pulsa **`Instant Rollback`** (o **`Promote to Production`**).
4. Confirma la acción: Vercel vuelve a servir inmediatamente la versión anterior sin esperar una recompilación.
5. Verifica la URL de producción cargando `/login` y `/schedule`, y abre después un PR de corrección o `git revert` para que `main` quede alineada con lo desplegado.

#### Opción B — Rollback por código en Git (`git revert`, limpio y trazable)
1. Identifica el commit de merge squash problemático en `main` (`git log --oneline -n 5`).
2. Crea una rama nueva desde `main`:
   ```bash
   git checkout main
   git pull origin main
   git checkout -b fix/revert-t-xx
   git revert <sha-del-merge>
   ```
3. Ejecuta `pnpm verify` en local, sube la rama y abre un PR contra `main`.
4. Con CI `verify` en verde (y revisión si era tarea `[DELICADA]`), fusiona el PR: Vercel desplegará automáticamente la versión revertida.

### 7.2 Rollback de Base de Datos en Supabase

- **En desarrollo y pruebas con datos 100% sintéticos (Nivel de riesgo 3):**
  - Usa exclusivamente los scripts transaccionales (`BEGIN; ... COMMIT;`) documentados y verificados automáticamente en [supabase/README.md](../supabase/README.md) (secciones **A–I** para revertir una migración concreta respetando el orden de dependencias FK, o sección **J** para revertir el esquema completo).
  - Si se revierte Storage (`patient-files`), vacía primero el bucket desde el Dashboard o Storage API; **nunca** ejecutes `DELETE FROM storage.objects` por SQL en Supabase Cloud.
- **En producción con pacientes reales (Nivel de riesgo 4):**
  - **PROHIBIDO** ejecutar `DROP TABLE` o scripts manuales destructivos.
  - Restaurar siempre mediante **Supabase Pro Backup / Point-in-Time Recovery (PITR)** a un instante inmediatamente anterior a la migración fallida, con **aprobación explícita de Augusto** y ventana de mantenimiento comunicada a la clínica.

---

## 8. Registro de verificación de despliegue y rollback

### Evidencia ya verificada automáticamente y en preview

| Comprobación | Fecha | Alcance verificado | Resultado |
|---|---|---|---|
| **Despliegue preview real en Vercel** | 2026-12-16 | Proyecto `augustoalrs-projects/dentalcare` con `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` activas (PR #49 / `T-11`), estado `READY`, validación funcional de Augusto | **PASÓ** |
| **10 suites de migración y RLS en PostgreSQL 17** | Continuo en cada PR (`pnpm db:verify`) | `baseSchemaRls`, `clinicSettingsAudit`, `patientsRls`, `patientFilesStorageRls`, `archiveRestorePurgeRls`, `treatmentsCatalogRls`, `appointmentsRls`, `clinicDualCurrencyRls`, `quotesRls`, `invoicesPaymentsRls` (idempotencia doble + aislamiento multi-clínica) | **10/10 VERDE** |
| **6 pruebas automáticas de rollback SQL en PostgreSQL 17** | Continuo en cada PR (`pnpm db:verify`) | 5 rollbacks individuales (`T-07`, `T-08`, `T-09b`, `T-10`, `T-11`) + 1 rollback completo de las 10 migraciones ejecutados desde [supabase/README.md](../supabase/README.md) contra PostgreSQL 17 | **6/6 VERDE** |
| **Verificación de build sin sourcemaps y cabeceras HTTP** | `T-12` (`pnpm verify`) | `vite.config.ts` (`sourcemap: false`), `dist/` sin archivos `.map`, `vercel.json` con rewrite SPA + 4 cabeceras de seguridad, escaneo estático de `@sentry/browser` aislado y tests anti-PII | **VERDE** |

### Registro de prueba manual de rollback en Preview / Producción (`T-12`)

> Completar esta fila cuando Augusto realice la prueba práctica de rollback (Opción A *Instant Rollback* en Vercel) sobre el preview/deployment de `T-12`:

| Fecha | Entorno | Deployment inicial (`READY`) | Deployment destino (rollback) | Tiempo de recuperación | Verificación post-rollback (`/login`, `/schedule`, cabeceras) | Resultado |
|---|---|---|---|---|---|---|
| _Pendiente validación de Augusto en preview de T-12_ | Vercel (`augustoalrs-projects/dentalcare`) | `_anotar ID/URL_` | `_anotar ID/URL_` | `_< 1 min_` | `_Confirmar carga limpia y cabeceras HTTP_` | `PENDIENTE` |
