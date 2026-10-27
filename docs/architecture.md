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

## Autenticación: capa HTTP (Fase 1, Etapas 3 y 4)

Implementado: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/session` y
`POST /api/auth/logout`. Todavía no hay rutas de negocio privadas ni interfaz.

- **Orden de middleware** en `createApp` (de fuera hacia dentro): `trust proxy` → Helmet →
  `Cache-Control: no-store` en `/api/auth` → comprobación de `Origin` en `/api` → límites por IP de
  registro y login → `express.json` (límite de 100 kB) → rutas. La
  comprobación de `Origin` va antes del parser: una petición de otro origen recibe 403 aunque su
  cuerpo sea inválido o enorme. `authService` y `httpConfig` son obligatorios en `createApp`.
- **Configuración**: `APP_ORIGIN` (origen exacto; por defecto `http://localhost:5173` en desarrollo;
  obligatorio y https en producción) y `config/http.ts`, que deriva de él el nombre de la cookie y si es
  `Secure`. `TRUST_PROXY` y `LOG_HASH_KEY` se han aplazado: nada las usa aún (la IP real hará falta
  con el rate limiting; la clave del HMAC de los correos, con el registro de fallos de login).
  `loadDotEnvFile()` carga el `.env` solo desde `server.ts`, no al importar `env.ts`.
- **Helmet** (`middleware/securityHeaders.ts`): CSP propia de una API JSON (`default-src 'none';
frame-ancestors 'none'`); HSTS de 180 días solo si la web va por https; resto por defecto. Si algún
  día Express sirve la web, esas rutas necesitarán otra política.
- **`Origin`** (`middleware/originCheck.ts`): en los métodos que cambian estado (todos salvo GET,
  HEAD y OPTIONS) debe existir y coincidir exactamente con `APP_ORIGIN`; ausente, `null` u otro valor
  da 403 `ORIGIN_NOT_ALLOWED` sin reflejar el valor recibido. Un cliente que no sea un navegador (curl,
  Postman) no lo envía y es rechazado: la API es solo para la web propia.
- **Registro**: exige `Content-Type: application/json` (415), valida con `registerRequestSchema`
  (400 `VALIDATION_ERROR` con `details` opcionales `{path, message}` que nunca incluyen valores ni
  nombran claves desconocidas) y llama a `authService.register`.

  | Resultado                                             | HTTP                                   | Cookie |
  | ----------------------------------------------------- | -------------------------------------- | ------ |
  | Registro correcto                                     | 201 `{ user: {id, email}, csrfToken }` | Sí     |
  | Correo duplicado                                      | 409 `EMAIL_TAKEN`                      | No     |
  | Contraseña común                                      | 400 `PASSWORD_TOO_COMMON`              | No     |
  | Cuerpo inválido / JSON mal formado / demasiado grande | 400 / 400 `INVALID_JSON` / 413         | No     |
  | `Origin` no permitido / tipo de contenido erróneo     | 403 / 415                              | No     |
  | Fallo interno                                         | 500 genérico                           | No     |

  El cuerpo del 201 nunca incluye el identificador de sesión (solo viaja en la cookie), su hash ni
  ningún hash de contraseña. La cookie se escribe únicamente después de que el servicio confirme el
  registro.

- **Cookie de sesión** (`http/sessionCookie.ts`): `dogapp_sid` en desarrollo (http) y
  `__Host-dogapp_sid` con web https; siempre `HttpOnly`, `SameSite=Lax`, `Path=/` y sin `Domain`;
  `Secure` con https. Es persistente: `Max-Age` es el tiempo que queda hasta `expiresAt` con tope de
  30 días. No prolonga ni reactiva nada: la validez la decide el servidor con el reloj de PostgreSQL.
  No se escribe si el identificador no es válido o la sesión ya caducó. En `localhost` las cookies no
  se aíslan por puerto.
- **CSRF**, dos clases de ruta:
  1. _Anónimas que crean sesión_ (registro y login): `Origin` exacto,
     `Content-Type: application/json`, `SameSite=Lax` y ausencia de CORS. Un formulario entre sitios
     solo puede enviar urlencoded/multipart/text-plain (415) y un `fetch` entre orígenes con JSON exige
     un preflight que fallaría sin cabeceras CORS.
  2. _Autenticadas que cambian estado_ (logout y las futuras de datos): además de `Origin`, token CSRF
     ligado a la sesión en la cabecera `X-CSRF-Token`, comparado en tiempo constante
     (`csrfTokensMatch`). El cliente lo recibe en las respuestas de registro/login y de
     `GET /api/auth/session` y lo guarda en memoria. Implementado en `requireCsrf`, que va después de
     `requireAuth`.
     `Origin` por sí solo no basta para la clase 2: puede faltar o ser `null` y no distingue aplicaciones
     del mismo sitio con otro puerto si `APP_ORIGIN` estuviera mal configurado.
- **Registro de seguridad** (`logging/securityLog.ts`): una línea JSON por evento con lista blanca de
  campos **por evento**: método, ruta sin consulta y estado en todos; `userId` (UUID), `Origin`
  truncado, `ip`, `emailId`, `limiter`, `errorCode` y `count` solo en los eventos que los
  necesitan, y cada valor se valida. No admite cuerpos, cabeceras, cookies, tokens, contraseñas,
  hashes ni correos. Los errores 500 registran solo el mensaje del error, nunca el cuerpo de la
  petición.
  - **IP**: solo en `login_failed`, `rate_limited` y `csrf_rejected`. Finalidad: detectar y
    analizar fuerza bruta, abuso y ataques CSRF; no se usa para nada más. Es un dato personal: su
    retención debe limitarse al tiempo necesario para la seguridad y definirse antes de producción
    (Fase 6). Es la IP que calcula Express (`req.ip`), nunca se lee de cabeceras de proxy sin
    `TRUST_PROXY` configurado.
  - **Correo**: nunca en claro. `emailId` es el HMAC-SHA-256 del correo normalizado con
    `LOG_HASH_KEY`, truncado a 16 caracteres hexadecimales; permite correlacionar intentos contra un
    mismo correo, y sin la clave no se revierte con un diccionario. Cambiar la clave cambia todos los
    identificadores.
  - Eventos: `origin_rejected`, `unsupported_media_type`, `validation_failed`,
    `register_email_taken`, `register_password_too_common`, `register_succeeded`,
    `login_succeeded`, `login_failed`, `logout_succeeded`, `csrf_rejected`, `rate_limited`,
    `session_revocation_failed`, `session_purged` y `session_purge_failed`.

### Etapa 4: sesión, login, logout, límites y limpieza

- **Rutas**:

  | Ruta                      | Acceso                | Protecciones                                          |
  | ------------------------- | --------------------- | ----------------------------------------------------- |
  | `GET /api/health`         | Pública               | —                                                     |
  | `POST /api/auth/register` | Pública (crea sesión) | `Origin`, límite por IP, JSON, Zod                    |
  | `POST /api/auth/login`    | Pública (crea sesión) | `Origin`, límites por IP y por correo + IP, JSON, Zod |
  | `GET /api/auth/session`   | Sesión válida         | `requireAuth` (método seguro: sin CSRF)               |
  | `POST /api/auth/logout`   | Sesión válida         | `Origin`, `requireAuth`, `requireCsrf`                |

- **Lectura de la cookie** (`http/requestCookies.ts`): solo el nombre exacto del entorno
  (`dogapp_sid` o `__Host-dogapp_sid`); la cookie del otro entorno y los nombres parecidos se
  ignoran. Dos o más cookies con ese nombre, o un valor que no sea un identificador canónico de
  43 caracteres base64url, se tratan como inválidas (no se elige ninguna). Resultado: `absent`,
  `invalid` o `present`.
- **`requireAuth`**: sin cookie → 401 sin consultar la base de datos. Cookie inválida o sesión
  inexistente, caducada (30 días), inactiva (7 días) o revocada → 401 `UNAUTHENTICATED` indistinguible
  y se ordena borrar la cookie. Un fallo de infraestructura es un 500 genérico y no toca la cookie. El
  contexto (`res.locals.auth`) lleva usuario, token CSRF y caducidad, nunca el identificador de sesión.
- **`requireCsrf`**: ausente, vacío, repetido o incorrecto → 403 `CSRF_INVALID` y se registra
  `csrf_rejected` (con IP y usuario, sin tokens). Una petición sin sesión recibe 401 antes que 403.
- **Login**: 200 con `{ user, csrfToken }` y cookie nueva (identificador y token nuevos en cada login),
  o 401 `INVALID_CREDENTIALS` con el mismo cuerpo y cabeceras para cuenta inexistente y contraseña
  incorrecta (el servicio verifica contra el hash señuelo). Rehash de hashes antiguos tras el éxito.
- **`GET /api/auth/session`**: 200 con `{ user, csrfToken }` o 401 `UNAUTHENTICATED`. Puede
  actualizar `last_activity_at` (como máximo cada 5 minutos).
- **Logout**: borra la fila de la sesión y, solo si se confirmó, borra la cookie y responde 204. Si
  falla la base de datos: 500 genérico y la cookie **se conserva** (el cliente no debe creer que cerró
  sesión cuando sigue viva en el servidor; puede reintentar). Sin sesión válida: 401 y se borra la
  cookie obsoleta.
- **Revocación de la sesión previa**: tras un registro o login **correcto**, si la petición traía una
  cookie bien formada, se revoca esa sesión. Es de mejor esfuerzo y se ejecuta **después** de crear la
  sesión nueva (ya confirmada): si falla, la operación sigue siendo un éxito (devolver 500 sería
  ambiguo porque la cuenta y la sesión nuevas ya existen), se registra `session_revocation_failed`
  con el código del error, y la sesión anterior, del propio cliente, caduca por sí sola. Nunca se
  revoca con un login o registro fallido ni antes de tener credenciales válidas. No requirió cambios
  en el servicio ni en sus transacciones; una revocación atómica con la creación sería posible dentro
  de una transacción del servicio, pero hoy no compensa el cambio.
- **Rate limiting** (`middleware/rateLimit.ts`, `express-rate-limit`): 5 registros/hora por IP; 10
  peticiones de login/15 min por IP; 5 **fallos** de login/15 min por correo + IP (un login correcto no
  consume cupo). 429 genérico `RATE_LIMITED` con `Retry-After` y cabeceras `RateLimit` /
  `RateLimit-Policy`. Los límites por IP van antes de analizar el cuerpo; las IPv6 se agrupan por
  subred. Las peticiones rechazadas por `Origin` no consumen cupo.
  - **Limitaciones**: el almacén es en memoria y por proceso (se vacía al reiniciar y no se comparte
    entre instancias: con varias instancias hará falta un almacén compartido); un cliente abusivo
    bloquea a quien comparta su IP; no hay bloqueo de cuentas. Por sí solo no constituye una solución
    de producción completa.
- **`TRUST_PROXY`**: `false` por defecto (se usa la IP de la conexión y se ignora
  `X-Forwarded-For`). Solo se admite `false` o un número de saltos de 1 a 10; `true` se rechaza
  porque permitiría falsificar la IP y eludir los límites. El número debe ser EXACTAMENTE el de proxies
  de confianza de la infraestructura real: de menos, todos compartirán la IP del proxy; de más, un
  cliente podrá falsificar la suya.
- **`LOG_HASH_KEY`**: mínimo 32 caracteres; obligatoria en producción; en desarrollo y pruebas, si
  falta, se genera una clave aleatoria efímera por proceso. Nunca se imprime ni se registra.
- **Limpieza periódica** (`auth/sessionPurge.ts`): `purgeExpired` al arrancar y cada hora. El
  temporizador es `unref` (no mantiene vivo el proceso), no hay dos ejecuciones simultáneas, `stop()`
  espera a la ejecución en curso antes de cerrar el pool y un fallo se registra (solo el código del
  error) sin tumbar el proceso.
- **Limitación: no desplegar públicamente.** Aunque ya hay límites, la API no está lista para
  producción: faltan el almacén compartido (si hay varias instancias), la configuración de proxy real,
  la retención de logs con IP, copias de seguridad, TLS y la revisión de seguridad de la Fase 6. Cada
  registro o login cuesta unos 80 ms de CPU y 64 MiB (el pool de hilos de libuv limita a 4 los hashes
  simultáneos).

## Verificación de cuentas por correo (diseño previsto, Etapa 5; sin implementar)

El modelo actual (`users`: `id`, `email`, `password_hash`, fechas) **no tiene estado de
verificación**. Incorporarla es una ampliación aditiva, sin rehacer el registro ni el login:

- **Migración** (una sola, nueva; las migraciones aplicadas no se editan): `users.email_verified_at
timestamptz NULL` (nulo = no verificada) y una tabla de tokens de verificación con el SHA-256 del
  token (`bytea`, clave primaria), `user_id` con `ON DELETE CASCADE`, el correo a verificar,
  `created_at`, `expires_at` y `consumed_at`. Un solo token activo por usuario, de un único uso y
  con caducidad corta; el token son 32 bytes aleatorios y en la base de datos solo se guarda su hash.
  La verificación se hará con `POST` (no `GET`) para que los previsualizadores de enlaces no la
  consuman.
- **Cuándo**: como Etapa 5, justo después de esta y **antes de la primera función privada (Fase 2)**.
- **Qué cambia entonces**: la consulta de sesión y los DTO incorporan `emailVerified` (campo nuevo);
  el registro dejará de revelar si un correo existe (hoy responde 409, aceptado hasta entonces) y
  avisará por correo; hará falta un proveedor de envío (decisión pendiente, Fase 6) y, en desarrollo,
  un transporte que escriba en consola.
- **Garantía de acceso**: una cuenta no verificada podrá iniciar sesión y consultar su estado, pero
  **no acceder a funciones privadas**. Las rutas privadas se montarán con una única cadena
  (`requireAuth` → `requireCsrf` → `requireVerified`), de modo que añadir la última guarda sea
  tocar un solo sitio, con un test de que ninguna ruta privada se monta sin ella.

## Pendiente para fases posteriores

CI, autenticación y sesiones (con sus pruebas), modelo de datos definitivo. Ver `docs/roadmap.md`.
