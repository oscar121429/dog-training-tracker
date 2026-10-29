# Dog Training App

Aplicación web multiusuario para el seguimiento del adiestramiento canino. Estado actual: implementadas las Fases 0 a 4 del roadmap (cimientos, autenticación con verificación de correo, mascotas, catálogo de ejercicios y registro de sesiones de entrenamiento). Está preparada la base de la **planificación diaria por turnos** (contratos compartidos y migración `add-training-shifts`, aplicada en `dogapp_test` pero **no** en `dogapp_dev`); todavía no existen sus repositorios, rutas ni interfaz (ver «Migraciones» y `docs/roadmap.md`). Quedan el panel de progreso (Fase 5) y la preparación para producción (Fase 6).

## Requisitos

- Node.js >= 22 y npm
- PostgreSQL 13 o superior (usa `gen_random_uuid()` nativo; instalación nativa, probado con v18 en
  Windows 11)

## Estructura

| Carpeta   | Contenido                                                     |
| --------- | ------------------------------------------------------------- |
| `client/` | React + Vite + React Router + Tailwind CSS                    |
| `server/` | Express + TypeScript + `pg`; migraciones SQL en `migrations/` |
| `shared/` | Tipos y esquemas Zod compartidos (`@dog-training/shared`)     |
| `docs/`   | Documentación técnica y `roadmap.md` (plan de fases)          |

## Instalación

```powershell
npm install        # instala todo y compila shared (postinstall)
copy .env.example .env
```

Edita `.env` (ignorado por Git) con tus datos. `DATABASE_URL` tiene el formato
`postgresql://USUARIO:CONTRASEÑA@localhost:5432/NOMBRE_BD`; si la contraseña lleva caracteres
especiales, codifícala en formato URL. Crea antes una base de datos vacía para el proyecto.

`APP_ORIGIN` es el origen exacto de la web (por defecto `http://localhost:5173` en desarrollo; en
producción es obligatorio y debe ser https). La API solo acepta peticiones que cambian estado cuya
cabecera `Origin` coincida con él, así que en desarrollo hay que abrir la web en
`http://localhost:5173` (no en `127.0.0.1` ni en otro puerto).

`TRUST_PROXY` (opcional, `false` por defecto) indica cuántos proxies de confianza hay entre el
cliente y la API; solo admite `false` o un número de 1 a 10, nunca `true`. Debe coincidir con la
infraestructura real: de menos, todos compartirán la IP del proxy; de más, un cliente podrá
falsificar su IP y eludir los límites de peticiones. `RESEND_API_KEY` y `EMAIL_FROM` configuran el envío del correo de verificación con
[Resend](https://resend.com) (ver "Correo de verificación"). `LOG_HASH_KEY` (mínimo 32 caracteres) es la
clave con la que se identifican los correos en los logs de seguridad; es obligatoria en producción y
en desarrollo se usa una efímera si falta. Genera una con
`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`.

## Ejecución

```powershell
npm run dev          # shared (watch) + API en :3000 + web en :5173
npm run dev:server   # solo API
npm run dev:client   # solo web (proxy /api -> localhost:3000)
```

Comprobación: abre <http://localhost:5173> o `curl http://localhost:3000/api/health`.

- BD disponible: `200 {"status":"ok","database":"up"}`
- BD no disponible: `503 {"status":"error","database":"down","message":"Servicio no disponible"}`

## Scripts

| Script                                | Acción                                            |
| ------------------------------------- | ------------------------------------------------- |
| `npm run build`                       | Compila shared, server y client                   |
| `npm run typecheck`                   | TypeScript en todos los workspaces                |
| `npm test`                            | Pruebas del servidor (Vitest + Supertest)         |
| `npm run lint`                        | ESLint                                            |
| `npm run format` / `format:check`     | Prettier                                          |
| `npm run migrate:up` / `migrate:down` | Aplica / revierte una migración (node-pg-migrate) |
| `npm run migrate:create -- nombre`    | Crea una migración SQL nueva                      |

## Pruebas

```powershell
npm test                       # una pasada (desde la raíz)
npm run test:watch -w server   # modo watch
```

Vitest + Supertest en `server/`. Las pruebas no necesitan `.env` ni PostgreSQL: usan
`createApp({ checkDatabase })` con una comprobación simulada y no abren puertos.

### Pruebas de integración (con PostgreSQL)

Usan una base **independiente** cuyo nombre debe terminar en `_test`. Crea la base una vez con un
superusuario de PostgreSQL (el rol de la aplicación no tiene `CREATEDB`):

```sql
CREATE DATABASE dogapp_test OWNER dogapp;
```

Después crea `.env.test` en la raíz (ignorado por Git) con
`TEST_DATABASE_URL=postgresql://USUARIO:CONTRASEÑA@localhost:5432/dogapp_test` y ejecuta
`npm run test:int`. Las guardas rechazan cualquier base que no acabe en `_test` o que coincida con
`DATABASE_URL`. `npm run migrate:up:test` aplica las migraciones solo en esa base.

Ten en cuenta que `npm run test:int` aplica antes las migraciones pendientes en `dogapp_test`
(`globalSetup`) y, entre pruebas, **vacía todas sus tablas** salvo `pgmigrations` (también el catálogo
de ejercicios sembrado por la migración). Algunas pruebas revierten y vuelven a aplicar migraciones, de
modo que los identificadores y fechas de `pgmigrations` cambian entre ejecuciones. Nunca se ejecuta
contra `dogapp_dev`.

## Correo de verificación

El registro crea la cuenta **sin verificar** y envía un correo con un enlace
(`APP_ORIGIN/verify-email#token=...`) que caduca a las 24 horas y solo se puede usar una vez. La persona
confirma en la página `/verify-email` y después inicia sesión; una cuenta sin verificar no puede iniciar
sesión.

El envío usa [Resend](https://resend.com) mediante el SDK oficial. **Hasta que lo configures no se envía
ningún correo** (el registro funciona y responde `emailSent: false`). Para probar el envío real:

1. Crea una cuenta en Resend y una clave de API.
2. Verifica un dominio de envío en Resend (registros DNS SPF y DKIM). `onboarding@resend.dev` solo sirve
   para pruebas limitadas.
3. En `.env` define `RESEND_API_KEY` y `EMAIL_FROM` (juntas). En producción son obligatorias.
4. Opcional: `EMAIL_LOGO_URL` con una URL pública https del logotipo.
5. `APP_ORIGIN` debe ser la URL real de la web: el enlace del correo apunta a ella.

Los tests nunca envían correos ni usan credenciales reales.

## Migraciones

Archivos `.sql` en `server/migrations/` con secciones `-- Up Migration` y `-- Down Migration`.
Migraciones actuales:

- `1700000000000_enable-citext`: habilita la extensión `citext` (correos sin distinguir mayúsculas).
- `1793035573167_create-users-and-sessions`: tablas `users` y `sessions` de la Fase 1. Su `down`
  se niega a eliminar las tablas si contienen filas.
- `1793124816616_add-email-verification`: `users.email_verified_at` y la tabla
  `email_verification_tokens` (solo se guarda el hash del token). Su `down` se niega a revertir si hay
  tokens o usuarios verificados. Aplicada en `dogapp_dev` y en `dogapp_test`; las cuentas que
  existieran al aplicarla quedaron sin verificar.
- `1793300000000_create-pets`: tabla `pets` de la Fase 2 (propietario, datos de la mascota y
  restricciones). Su `down` se niega a revertir si hay mascotas. Aplicada en `dogapp_dev` y en
  `dogapp_test`.
- `1793400000000_create-exercises`: tablas `exercises` y `exercise_levels` de la Fase 3 y el catálogo
  inicial de 15 ejercicios predefinidos (3 niveles cada uno). Su `down` se niega a revertir si hay
  ejercicios personalizados. Aplicada en `dogapp_dev` y en `dogapp_test`.
- `1793500000000_create-training-logs`: aplicada en `dogapp_dev` y en `dogapp_test`. Añade
  `UNIQUE (id, user_id)` a `pets` (aditivo) y crea la tabla `training_logs` (sesiones de
  entrenamiento) con FK compuesta `(pet_id, user_id)` hacia `pets` (borrado en cascada), FK `level_id`
  hacia `exercise_levels` sin cascada, `CHECK` de puntuación 0–4 y observaciones ≤1.000, e índices de
  historial. Su `down` se niega a revertir si hay sesiones.
- `1793600000000_add-training-shifts`: **aplicada en `dogapp_test` y NO aplicada en `dogapp_dev`.**
  Base de la planificación diaria por turnos (`casa`, `manana`, `tarde`, `noche`):
  - Crea `pet_training_shifts` (un turno por mascota con su estado activo o no; las mascotas existentes
    reciben los cuatro turnos activos) y `pet_plan_items` (la lista ordenada de ejercicios de cada turno,
    con un máximo de 30 por turno reforzado en la base de datos, y un mismo ejercicio no puede repetirse
    en un turno pero sí estar en varios).
  - Amplía `training_logs`: nueva columna `exercise_id` (rellenada y obligatoria; la FK de `level_id`
    pasa a ser compuesta `(level_id, exercise_id)`) y columna `shift`, **nulable**: los registros
    existentes conservan sus datos con `shift = NULL` («sin turno»). Un índice único parcial permite una
    sola puntuación por mascota, ejercicio, fecha y turno cuando hay turno.
  - Su `down` se niega a revertir si hay elementos de plan, turnos desactivados o registros con turno.
  - **El código actual ya la necesita:** la API de registros (`/api/training-logs`) y las secciones de
    historial consultan `training_logs.exercise_id` y `shift`, así que fallarán contra `dogapp_dev`
    mientras no se aplique. No arranques la aplicación contra `dogapp_dev` para probar los registros
    hasta migrarla (con autorización).

  Procedimiento (solo con autorización expresa y confirmando la base de destino): primero en
  `dogapp_test` con `npm run migrate:up:test` y después `npm run test:int`; revisar; y solo entonces
  `npm run migrate:up` en `dogapp_dev`. Para volver atrás en pruebas: `npm run migrate:down:test`
  (revierte solo la última).

## Seguridad

- `.env` y `.env.*` están en `.gitignore`; solo se versiona `.env.example`.
- Las variables se validan con Zod al arrancar; los errores muestran nombres, nunca valores.
- Las respuestas HTTP no incluyen detalles internos ni trazas.
- **Limitación conocida: no desplegar públicamente la API.** Hay límites de peticiones (registro y
  login), pero el almacén es en memoria y por proceso (con varias instancias haría falta uno
  compartido), cada registro o login cuesta ~80 ms de CPU y 64 MiB de memoria (Argon2id) y faltan las
  protecciones de producción de la Fase 6. Ver `docs/roadmap.md`.
