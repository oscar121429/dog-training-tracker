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

## Pendiente para fases posteriores

CI, autenticación y sesiones (con sus pruebas), modelo de datos definitivo. Ver `docs/roadmap.md`.
