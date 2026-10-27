# Dog Training App

Aplicación web multiusuario para el seguimiento del adiestramiento canino. Estado actual: **Fase 0** (cimientos). Solo existe `GET /api/health`.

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
falsificar su IP y eludir los límites de peticiones. `LOG_HASH_KEY` (mínimo 32 caracteres) es la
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

## Migraciones

Archivos `.sql` en `server/migrations/` con secciones `-- Up Migration` y `-- Down Migration`.
Migraciones actuales:

- `1700000000000_enable-citext`: habilita la extensión `citext` (correos sin distinguir mayúsculas).
- `1793035573167_create-users-and-sessions`: tablas `users` y `sessions` de la Fase 1. Su `down`
  se niega a eliminar las tablas si contienen filas.

## Seguridad

- `.env` y `.env.*` están en `.gitignore`; solo se versiona `.env.example`.
- Las variables se validan con Zod al arrancar; los errores muestran nombres, nunca valores.
- Las respuestas HTTP no incluyen detalles internos ni trazas.
- **Limitación conocida: no desplegar públicamente la API.** Hay límites de peticiones (registro y
  login), pero el almacén es en memoria y por proceso (con varias instancias haría falta uno
  compartido), cada registro o login cuesta ~80 ms de CPU y 64 MiB de memoria (Argon2id) y faltan las
  protecciones de producción de la Fase 6. Ver `docs/roadmap.md`.
