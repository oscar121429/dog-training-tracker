# Arquitectura (Fase 0)

## Decisiones técnicas

- **Monorepo con npm workspaces** (`shared`, `server`, `client`); un solo `npm install`.
- **ESM en todo el proyecto**. Server y shared usan `NodeNext` (imports con extensión `.js`); el client usa resolución `bundler`.
- **shared se compila a `dist/`** para que Node pueda importarlo en producción. `npm run dev` lo mantiene en modo watch; `postinstall` lo compila.
- **`app.ts` separado de `server.ts`**: `createApp(deps)` no abre puertos y recibe dependencias inyectadas (p. ej. `checkDatabase`), lo que permite probar con Supertest sin PostgreSQL real.
- **Configuración**: `.env` en la raíz, cargado con `process.loadEnvFile` (sin dependencia `dotenv`) y validado con Zod.
- **Migraciones**: `node-pg-migrate` con archivos SQL (`-- Up/Down Migration`); lee `DATABASE_URL` del `.env` raíz con `--envPath`, que requiere `dotenv` instalado (dependencia opcional de la CLI que, si falta, se ignora sin avisar). El `down` de citext se niega a ejecutarse si hay columnas que lo usan.
- **Desarrollo del API**: `tsx watch`. Producción: `tsc` + `node dist/server.js`.
- **Tailwind CSS v4** mediante el plugin oficial de Vite.
- **Proxy de Vite** `/api` → `localhost:3000`: sin CORS en desarrollo y misma origen (cookies de sesión en la Fase 1).

## Pruebas

Vitest + Supertest en `server/` (ver `README.md`). Se prueba `createApp` con dependencias simuladas, sin BD real ni `.env`. `tsconfig.build.json` excluye los tests de `dist`, pero `typecheck` sí los comprueba.

## Autenticación: fundamentos criptográficos (Fase 1)

Módulos en `server/src/auth/`, sin dependencia de HTTP ni de la base de datos:

- **Contraseñas** (`passwordHasher.ts`): Argon2id con `@node-rs/argon2`, operaciones asíncronas (corren
  en el pool de hilos de libuv). Parámetros explícitos y más exigentes que el mínimo de OWASP para
  Argon2id (19 MiB, 2 pasadas, 1 hilo): **memoria 65536 KiB (64 MiB), 3 pasadas, 1 hilo de
  paralelismo, hash de 32 bytes**, versión 0x13 (v=19) y sal aleatoria de 16 bytes por hash. En el
  equipo de desarrollo cada hash tarda unos 80 ms. Los hashes con otros parámetros (p. ej. los
  anteriores de 19 MiB y 2 pasadas) siguen siendo válidos, porque cada hash lleva sus parámetros;
  `needsRehash()` los marca y la actualización se hace en el login, solo después de verificar
  correctamente la contraseña. La contraseña se pasa tal cual: sin recortar ni normalizar Unicode.
  `verifyPassword` devuelve `false` (no lanza) ante un hash mal formado.
  La biblioteca declara `Algorithm` y `Version` como `const enum`, incompatibles con `isolatedModules`,
  por lo que se usan sus valores numéricos (Argon2id = 2, v0x13 = 1) verificados en los tests.
- **Contraseñas comunes** (`commonPasswordList.ts`, `commonPasswords.ts`): lista local mantenida a
  mano (solo entradas de 12 o más caracteres, en minúsculas y sin duplicados; los tests lo exigen).
  La comparación no distingue mayúsculas y no altera la contraseña.
- **Identificador de sesión** (`sessionTokens.ts`): 32 bytes del CSPRNG del sistema en base64url
  (43 caracteres). Solo se acepta la codificación canónica. En la base de datos se guarda únicamente su
  SHA-256 (`Buffer` de 32 bytes, columna `sessions.id_hash`).
- **Token CSRF**: 32 bytes aleatorios en base64url, independiente del identificador de sesión. Se
  compara en tiempo constante (`timingSafeEqual` sobre el SHA-256 de ambas cadenas, para no depender
  de la longitud).
- **Política de sesión** (`sessionPolicy.ts`): caducidad absoluta de 30 días, inactividad de 7 días y
  actualización de `last_activity_at` como máximo cada 5 minutos. En producción la validez la decide
  el reloj de la base de datos con las mismas desigualdades estrictas que implementan las funciones
  de este módulo.

## Autenticación: repositorios y servicio (Fase 1)

Sin Express, cookies ni CSRF HTTP; la capa HTTP llegará en etapas posteriores.

- **Repositorios** (`userRepository.ts`, `sessionRepository.ts`): reciben un `Queryable` (un `Pool` o,
  dentro de una transacción, un `PoolClient`), usan siempre consultas parametrizadas y devuelven tipos
  de dominio en camelCase. `User` nunca incluye el hash de la contraseña: solo
  `findCredentialsByEmail` lo devuelve y solo lo usa el login.
- **Correo único sin carrera**: `INSERT ... ON CONFLICT (email) DO NOTHING RETURNING`. Cero filas
  significa que el correo ya existe; no hay consulta previa y, dentro de una transacción, el conflicto
  no la aborta.
- **Caducidad con el reloj de PostgreSQL** (`now()`), con desigualdades estrictas y plazos tomados de
  `sessionPolicy.ts`: `created_at`, `last_activity_at` y `expires_at = now() + 30 días` salen del mismo
  `now()` al crear; una sesión es válida si `expires_at > now()` y `last_activity_at > now() - 7 días`.
- **`touch`**: `UPDATE ... SET last_activity_at = now()` solo si han pasado más de 5 minutos, y
  repitiendo en el propio `UPDATE` las condiciones de validez: no reactiva sesiones caducadas ni
  siquiera entre la lectura y la escritura, y nunca toca `expires_at` ni `created_at`. Peticiones
  simultáneas sobre una sesión antigua producen una sola escritura.
- **`purgeExpired`**: borra las sesiones caducadas por cualquiera de las dos reglas y devuelve cuántas.
  Se programará en una etapa posterior (no hay temporizador aún).
- **Transacciones** (`db/transaction.ts`): el registro crea usuario y sesión de forma atómica. La
  contraseña se hashea antes de abrir la transacción para no retener una conexión del pool durante los
  ~80 ms de Argon2. El login no usa transacción: cada paso es atómico por sí solo.
- **Servicio** (`authService.ts`, `createAuthService`): `register`, `login`, `logout` y
  `resolveSession`. Los resultados esperados (correo repetido, contraseña común, credenciales
  inválidas) son valores devueltos; los fallos de infraestructura se propagan como excepciones.
  - Registro: contraseña común → `PASSWORD_TOO_COMMON` antes de hashear; correo repetido →
    `EMAIL_TAKEN`; crea sesión nueva.
  - Login: el mismo resultado `INVALID_CREDENTIALS` para cuenta inexistente y contraseña incorrecta. Al
    crear el servicio se calcula un hash señuelo (contraseña aleatoria que no se guarda ni se
    registra) contra el que se verifica cuando la cuenta no existe. Cada login emite un identificador
    de sesión y un token CSRF nuevos. Si los parámetros de Argon2 han cambiado, tras verificar la
    contraseña se guarda un hash nuevo (solo si el hash sigue siendo el leído); si eso falla, el login
    continúa y se registra el error sin datos sensibles (solo tipo y código).
  - `resolveSession`: devuelve usuario, token CSRF y caducidad, nunca el identificador ni su hash, y
    actualiza la actividad como máximo una vez cada 5 minutos.
  - El identificador de sesión en claro solo sale del servicio al crear la sesión (registro y login).
- `postgresAuthService.ts` compone el servicio con los repositorios reales de PostgreSQL.

## Pendiente para fases posteriores

CI, autenticación y sesiones (con sus pruebas), modelo de datos definitivo. Ver `docs/roadmap.md`.
