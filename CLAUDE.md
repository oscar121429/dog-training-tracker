# CLAUDE.md — dog-training-tracker

Aplicación web multiusuario para el seguimiento del adiestramiento canino (mascotas, ejercicios y
registros diarios de progreso). Responde siempre en español; los mensajes de commit van en inglés
con Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`).

## Entorno

- Windows 11 con PowerShell (Git Bash disponible). Usa sintaxis de PowerShell (`copy`, `$env:VAR`).
- Node.js >= 22 y npm. PostgreSQL local nativo (v18).
- Fines de línea LF (`.gitattributes`).

## Stack y estructura

Monorepo con npm workspaces, ESM en todo el proyecto.

| Carpeta   | Contenido                                                                      |
| --------- | ------------------------------------------------------------------------------ |
| `client/` | React 19 + Vite + React Router + Tailwind CSS 4                                |
| `server/` | Express 5 + TypeScript + `pg` (sin ORM); migraciones SQL; tests Vitest         |
| `shared/` | Tipos y esquemas Zod compartidos (`@dog-training/shared`), compilado a `dist/` |
| `docs/`   | `architecture.md` (decisiones técnicas) y `roadmap.md` (fases)                 |

`server/src/app.ts` exporta `createApp(deps)` sin abrir puertos (dependencias inyectadas);
`server.ts` es el punto de entrada. `shared` debe estar compilado para que server y client lo importen
(`postinstall` y `npm run build` lo hacen).

## Comandos (raíz del repo)

| Comando                                         | Acción                                                            |
| ----------------------------------------------- | ----------------------------------------------------------------- |
| `npm run dev`                                   | shared (watch) + API en :3000 + web en :5173                      |
| `npm run dev:server` / `dev:client`             | Solo API / solo web (proxy `/api` → `localhost:3000`)             |
| `npm run build`                                 | Compila shared, server y client                                   |
| `npm run typecheck`                             | TypeScript en todos los workspaces (incluye los tests)            |
| `npm test`                                      | Vitest en `server` (una pasada)                                   |
| `npm run test:int`                              | Tests de integración, solo contra la BD `dogapp_test` (ver abajo) |
| `npm run migrate:up:test` / `migrate:down:test` | Migraciones solo en la BD de pruebas (con guardas)                |
| `npm run lint`                                  | ESLint                                                            |
| `npm run format` / `format:check`               | Prettier (escribe / solo comprueba)                               |
| `npm run migrate:up` / `migrate:down`           | Aplica / revierte una migración                                   |
| `npm run migrate:create -- nombre`              | Crea una migración SQL nueva                                      |

En `server/` también existe `npm run test:watch` y `npm run start` (`node dist/server.js`).

## Convenciones

- **TypeScript** estricto (`strict`, `noUncheckedIndexedAccess`). Imports con extensión `.js` en
  server y shared (`NodeNext`). Prefiere `async/await` (nunca `.then()`) y funciones arrow en callbacks.
- **Validación**: toda entrada externa (body, query, params, variables de entorno) se valida con Zod.
  Los esquemas compartidos viven en `shared/src` y se exportan desde `index.ts`.
- **SQL**: consultas siempre parametrizadas (`$1, $2...`) con `pg`. Nunca concatenar ni interpolar
  valores en el SQL. Sin ORM.
- **Migraciones**: archivos `.sql` en `server/migrations/` con `-- Up Migration` y `-- Down Migration`.
  Una migración aplicada no se edita: se crea otra. Nunca `DROP ... CASCADE` en un `down`.
- **Errores HTTP**: formato `{ "error": { "code", "message" } }`; nunca exponer trazas ni detalles
  internos al cliente (el detalle se registra en el servidor).
- **Tests**: junto al código. `*.test.ts` son unitarios (`npm test`); `*.int.test.ts` son de integración (`npm run test:int`) y solo se ejecutan contra una base cuyo nombre acaba en `_test`, definida en `TEST_DATABASE_URL` (`.env.test`, ignorado por Git). Nunca apuntes los tests a `dogapp_dev`.
  Los unitarios no usan base de datos real, `.env` ni puertos: usan
  `createApp({ ...mocks })` con Supertest. Los tests quedan fuera de `dist` (`tsconfig.build.json`).
- Estilo: Prettier (comillas simples, 100 columnas) y ESLint; ejecútalos, no los emules a mano.

## Seguridad y secretos

- **Nunca leas, imprimas ni copies el contenido de `.env`** ni de ninguna variable secreta. Si hace
  falta comprobar la configuración, muestra solo datos no sensibles (p. ej. host y nombre de BD).
- `.env` y `.env.*` están ignorados por Git; solo se versiona `.env.example` (sin valores reales).
  Nunca lo incluyas en un commit.
- Los mensajes de error de configuración muestran nombres de variables, no valores.

## Reglas de trabajo

- **Dependencias**: no instales, actualices ni cambies versiones sin justificarlo y sin avisar.
  Evita cambios de versión mayor.
- **Git**: no hagas `push` ni cambies de rama sin autorización. Haz commits solo si te lo piden.
- **Base de datos**: no ejecutes migraciones, y menos destructivas (`migrate:down`, borrados), sin
  autorización expresa. Antes de cualquier migración confirma la base de datos de destino.
- **Alcance**: respeta las fases de `docs/roadmap.md`. No implementes funcionalidades de fases
  futuras ni tomes decisiones marcadas como **[PENDIENTE]** sin autorización. Si falta información,
  pregunta en lugar de inventarla.
- **Antes de dar una tarea por terminada**, ejecuta lo pertinente: `npm run typecheck`,
  `npm test`, `npm run lint`, `npm run format:check` y `npm run build`, e informa con honestidad de
  lo que no hayas podido verificar.
- Cambios mínimos: no reemplaces archivos de configuración completos si basta una edición puntual.
