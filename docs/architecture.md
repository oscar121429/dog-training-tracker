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

## Pendiente para fases posteriores

CI, autenticación y sesiones (con sus pruebas), modelo de datos definitivo. Ver `docs/roadmap.md`.
