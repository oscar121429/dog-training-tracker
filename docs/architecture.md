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
    `EMAIL_TAKEN`; crea la cuenta SIN verificar y su token de verificación en una sola transacción.
    **No crea sesión.** El token en claro solo sale del servicio para enviarlo por correo.
  - Login: el mismo resultado `INVALID_CREDENTIALS` para cuenta inexistente y contraseña incorrecta. Al
    crear el servicio se calcula un hash señuelo (contraseña aleatoria que no se guarda ni se
    registra) contra el que se verifica cuando la cuenta no existe. Cada login emite un identificador
    de sesión y un token CSRF nuevos. Si los parámetros de Argon2 han cambiado, tras verificar la
    contraseña se guarda un hash nuevo (solo si el hash sigue siendo el leído); si eso falla, el login
    continúa y se registra el error sin datos sensibles (solo tipo y código).
  - `resolveSession`: devuelve usuario, token CSRF y caducidad, nunca el identificador ni su hash, y
    actualiza la actividad como máximo una vez cada 5 minutos.
  - Login: una cuenta con el correo sin verificar y la contraseña correcta devuelve
    `EMAIL_NOT_VERIFIED` (sin sesión ni rehash); con la contraseña incorrecta o una cuenta inexistente
    sigue siendo `INVALID_CREDENTIALS`.
  - El identificador de sesión en claro solo sale del servicio al crear la sesión (login).
- `postgresAuthService.ts` compone el servicio con los repositorios reales de PostgreSQL.

## Autenticación: capa HTTP (Fase 1, Etapas 3 y 4)

Implementado: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/session`,
`POST /api/auth/logout`, `POST /api/auth/verify-email` y `POST /api/auth/verification/resend`. Las rutas
de negocio privadas (`/api/pets`, `/api/exercises` y `/api/training-logs`) se describen en los apartados
siguientes y al final de este documento («Registros de entrenamiento»).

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
- **Registro cerrado por defecto** (`middleware/requireRegistrationOpen.ts`): `REGISTRATION_OPEN`
  (`true` o `false`; ausente = cerrado; cualquier otro valor impide arrancar) se lee al iniciar el
  servidor y llega a `HttpConfig.registrationOpen`. Con el registro cerrado, `POST /api/auth/register`
  responde 403 `REGISTRATION_CLOSED` (evento `register_closed`, sin datos de la petición). La
  comprobación va DESPUÉS de `Origin` y ANTES del límite de registros y del análisis del cuerpo: una
  petición rechazada no consume cupo ni se procesa. Solo se cambia desde el entorno (en Vercel, con
  una variable y un nuevo despliegue); no hay ningún endpoint que la modifique. Login, reenvío y
  verificación de correo no se ven afectados.
- **Registro**: exige `Content-Type: application/json` (415), valida con `registerRequestSchema`
  (400 `VALIDATION_ERROR` con `details` opcionales `{path, message}` que nunca incluyen valores ni
  nombran claves desconocidas) y llama a `authService.register`.

  | Resultado                                             | HTTP                                   | Cookie |
  | ----------------------------------------------------- | -------------------------------------- | ------ |
  | Registro correcto                                     | 201 `{ user: {id, email}, emailSent }` | No     |
  | Correo duplicado                                      | 409 `EMAIL_TAKEN`                      | No     |
  | Contraseña común                                      | 400 `PASSWORD_TOO_COMMON`              | No     |
  | Cuerpo inválido / JSON mal formado / demasiado grande | 400 / 400 `INVALID_JSON` / 413         | No     |
  | `Origin` no permitido / tipo de contenido erróneo     | 403 / 415                              | No     |
  | Fallo interno                                         | 500 genérico                           | No     |

  **El registro no crea sesión ni cookie**: la cuenta queda pendiente de verificar el correo (véase
  "Verificación de cuentas por correo"). El cuerpo del 201 nunca incluye el token de verificación, el
  enlace ni ningún hash. `emailSent` indica si el proveedor aceptó el correo; si es `false`, la cuenta
  existe igualmente y se puede pedir el reenvío.

- **Cookie de sesión** (`http/sessionCookie.ts`): `dogapp_sid` en desarrollo (http) y
  `__Host-dogapp_sid` con web https; siempre `HttpOnly`, `SameSite=Lax`, `Path=/` y sin `Domain`;
  `Secure` con https. Es persistente: `Max-Age` es el tiempo que queda hasta `expiresAt` con tope de
  30 días. No prolonga ni reactiva nada: la validez la decide el servidor con el reloj de PostgreSQL.
  No se escribe si el identificador no es válido o la sesión ya caducó. En `localhost` las cookies no
  se aíslan por puerto.
- **CSRF**, dos clases de ruta:
  1. _Anónimas_ (registro, login, confirmación y reenvío de la verificación): `Origin` exacto,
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
    `register_closed`, `register_email_taken`, `register_password_too_common`, `register_succeeded`,
    `login_succeeded`, `login_failed`, `logout_succeeded`, `csrf_rejected`, `rate_limited`,
    `session_revocation_failed`, `session_purged`, `session_purge_failed`,
    `verification_email_sent`, `verification_email_skipped`, `verification_email_failed`,
    `verification_resend_failed`, `email_verified` y `verification_token_rejected`.

### Etapa 4: sesión, login, logout, límites y limpieza

- **Rutas**:

  | Ruta                                 | Acceso                | Protecciones                                          |
  | ------------------------------------ | --------------------- | ----------------------------------------------------- |
  | `GET /api/health`                    | Pública               | —                                                     |
  | `POST /api/auth/register`            | Pública (crea cuenta) | `Origin`, registro abierto, límite por IP, JSON, Zod  |
  | `POST /api/auth/login`               | Pública (crea sesión) | `Origin`, límites por IP y por correo + IP, JSON, Zod |
  | `POST /api/auth/verify-email`        | Pública               | `Origin`, límite por IP, JSON, Zod                    |
  | `POST /api/auth/verification/resend` | Pública               | `Origin`, límites por IP y por correo + IP, JSON, Zod |
  | `GET /api/auth/session`              | Sesión válida         | `requireAuth` (método seguro: sin CSRF)               |
  | `POST /api/auth/logout`              | Sesión válida         | `Origin`, `requireAuth`, `requireCsrf`                |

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
- **Revocación de la sesión previa**: tras un login **correcto** (el registro ya no crea sesión), si la petición traía una
  cookie bien formada, se revoca esa sesión. Es de mejor esfuerzo y se ejecuta **después** de crear la
  sesión nueva (ya confirmada): si falla, la operación sigue siendo un éxito (devolver 500 sería
  ambiguo porque la cuenta y la sesión nuevas ya existen), se registra `session_revocation_failed`
  con el código del error, y la sesión anterior, del propio cliente, caduca por sí sola. Nunca se
  revoca con un login fallido (tampoco con uno de una cuenta sin verificar) ni antes de tener credenciales válidas. No requirió cambios
  en el servicio ni en sus transacciones; una revocación atómica con la creación sería posible dentro
  de una transacción del servicio, pero hoy no compensa el cambio.
- **Rate limiting** (`middleware/rateLimit.ts`, `express-rate-limit`): 5 registros/hora por IP; 10
  peticiones de login/15 min por IP; 5 **fallos** de login/15 min por correo + IP (un login correcto no
  consume cupo); además, para la verificación: 5 reenvíos/hora por IP, 3 reenvíos/hora por correo + IP
  (cuentan todas las peticiones, también las aceptadas) y 10 confirmaciones/15 min por IP. 429 genérico `RATE_LIMITED` con `Retry-After` y cabeceras `RateLimit` /
  `RateLimit-Policy`. Los límites por IP van antes de analizar el cuerpo; las IPv6 se agrupan por
  subred. Las peticiones rechazadas por `Origin` no consumen cupo.
  - **Almacén persistente en PostgreSQL** (`middleware/postgresRateLimitStore.ts`, tabla `rate_limits`,
    migración `1793900000000_create-rate-limits`). Los contadores se comparten entre todas las
    instancias y sobreviven a los reinicios; sin `rateLimitStoreFactory` (pruebas unitarias) se usa el
    almacén en memoria de la biblioteca. `server.ts` conecta el de PostgreSQL.
    - **Tabla**: `key_hash bytea PRIMARY KEY` (HMAC-SHA-256, 32 bytes, `CHECK` de longitud), `hits integer`
      (`CHECK (hits >= 0)`) y `reset_at timestamptz`, con un índice por `reset_at` para la limpieza. Sin
      más columnas: no se guarda IP, correo ni fecha de creación.
    - **HMAC**: la clave es `LOG_HASH_KEY`, pero se deriva una subclave propia (etiqueta
      `dogapp:rate-limit-key:v1`) para separarla de los identificadores de correo de los logs, y cada
      limitador tiene su prefijo (`login_ip:`, `register_ip:`…), de modo que el mismo identificador no
      comparte contador entre limitadores. Rotar `LOG_HASH_KEY` reinicia los contadores.
    - **Atomicidad**: `increment` es una única sentencia `INSERT … ON CONFLICT (key_hash) DO UPDATE`
      (el bloqueo de la fila serializa los incrementos concurrentes, desde cualquier instancia) y la
      caducidad de la ventana se decide con `now()` de PostgreSQL, no con la hora de cada instancia. Una
      sola sentencia es compatible con el modo transacción del pooler de Neon. `decrement` no baja de 0.
    - **Fallo cerrado**: si PostgreSQL falla, `increment` lanza `RateLimitStoreError` (mensaje fijo, sin el
      detalle de `pg`); la biblioteca lo pasa al manejador de errores y la ruta responde 500 genérico
      **sin invocar el servicio** (nunca se deja pasar sin contar). Solo se registra el evento
      `rate_limit_store_failed` con el limitador y el código del error. Un 429 (límite alcanzado) es una
      respuesta distinta. Excepción deliberada: `decrement` nunca rechaza, porque la biblioteca no espera
      esa promesa y un rechazo terminaría el proceso; si falla, la petición sigue contando (lado estricto).
    - **Limpieza**: `purgeExpiredRateLimits` borra las ventanas caducadas (un contador caducado ya se
      ignora y se reinicia en el siguiente incremento). `server.ts` la ejecuta junto con la de sesiones
      (cada hora); en serverless habrá que dispararla igual que la de sesiones (limpieza oportunista),
      cosa que aún no está conectada.
    - **Despliegue**: la migración debe estar aplicada ANTES de arrancar con esta versión: sin la tabla,
      el login, el registro y la verificación fallan cerrados (500). Con Neon, el almacén usa el
      endpoint pooler en tiempo de ejecución sin cambios (una sola sentencia por operación). El uso real
      en Vercel/Neon no está probado todavía.
  - **Limitaciones**: un cliente abusivo bloquea a quien comparta su IP; no hay bloqueo de cuentas.
- **`REGISTRATION_OPEN`**: `false` por defecto (registro cerrado). Solo `true` o `false`; ver «Registro cerrado por defecto».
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
  error) sin tumbar el proceso. Es para servidores de larga duración (local, Render): un temporizador
  no es fiable en serverless.
- **Tareas en segundo plano y limpieza en serverless (fase C del plan de Vercel)**. Una función
  serverless puede congelarse en cuanto responde, así que el trabajo posterior a la respuesta y los
  temporizadores no son fiables. Piezas nuevas (aún no conectadas al arranque: lo hará la adaptación
  a Vercel):
  - `auth/waitUntilTasks.ts` (`createWaitUntilBackgroundTasks`): implementa la misma interfaz
    `BackgroundTasks` que el servicio de verificación ya aceptaba por inyección (`deps.background`),
    y entrega a `waitUntil` de `@vercel/functions` la promesa del trabajo pendiente para que la
    plataforma mantenga viva la invocación hasta que termine (dentro de su duración máxima). No cambia
    el contrato del reenvío de verificación: sigue respondiendo ANTES de consultar si la cuenta
    existe. La promesa entregada nunca rechaza (las tareas capturan sus errores) y si `waitUntil`
    lanza (sin contexto de plataforma) se informa pero la petición no se ve afectada. Fuera de Vercel
    `waitUntil` no hace nada y la tarea se ejecuta igualmente.
  - `auth/opportunisticPurge.ts` (`createOpportunisticPurge`): limpieza de sesiones caducadas
    disparada por un inicio de sesión correcto (`AppDependencies.onLoginSucceeded`), en segundo
    plano y como mucho una vez por hora por instancia (nunca dos a la vez). Un fallo se registra solo
    con su código y no se reintenta hasta el siguiente intervalo; nunca afecta al login. Es solo
    higiene: las sesiones caducadas ya no se resuelven (lo decide PostgreSQL en cada consulta).
    Alternativa descartada: Vercel Cron (en el plan Hobby, una vez al día) exigiría un endpoint
    protegido con un secreto.
  - Dependencia nueva: `@vercel/functions` 3.x (solo para `waitUntil`). Arrastra `@vercel/oidc` y sus
    dependencias transitivas.
- **Limitación: no desplegar públicamente.** Aunque ya hay límites, la API no está lista para
  producción: faltan el almacén compartido (si hay varias instancias), la configuración de proxy real,
  la retención de logs con IP, copias de seguridad, TLS y la revisión de seguridad de la Fase 6. Cada
  registro o login cuesta unos 80 ms de CPU y 64 MiB (el pool de hilos de libuv limita a 4 los hashes
  simultáneos).

## Verificación de cuentas por correo (Fase 1, Etapa 5)

Implementada. Una cuenta no verificada **no tiene sesión ni puede obtenerla**, y su sesión, si de algún
modo existiera, nunca se resuelve.

### Flujo

1. `POST /api/auth/register` crea la cuenta sin verificar y su token en una única transacción, y envía
   el correo. Responde 201 `{ user, emailSent }`, **sin sesión ni cookie**.
2. El correo lleva el enlace `APP_ORIGIN/verify-email#token=...`. El token va en el **fragmento**: el
   navegador no lo envía al servidor ni en `Referer`, y no queda en los logs de acceso.
3. La página `/verify-email` del cliente lee el token, lo borra de la barra de direcciones y pide una
   **acción explícita** (botón). Abrir o escanear el enlace (antivirus, previsualizadores) no consume
   nada. Solo el `POST /api/auth/verify-email` consume el token; por `GET` esa ruta no existe (404).
4. La confirmación marca `users.email_verified_at` y consume el token **en una sola transacción**.
   Responde 200 `{ verified: true }`, sin sesión: la persona inicia sesión después.
5. Enlace inválido, desconocido, ya usado, invalidado por un reenvío o caducado: **la misma respuesta**,
   400 `INVALID_VERIFICATION_TOKEN`.

### Modelo de datos (migración `add-email-verification`)

- `users.email_verified_at timestamptz NULL` (nulo = sin verificar). Las cuentas existentes quedan sin
  verificar.
- `email_verification_tokens`: `token_hash bytea` (SHA-256, 32 bytes; clave primaria), `user_id` con
  `ON DELETE CASCADE`, `created_at`, `expires_at` y `consumed_at`, con restricciones de longitud del
  hash y de coherencia de fechas. **Solo se guarda el hash**: el token en claro únicamente existe en el
  correo.
- Índice único parcial: **como máximo un token sin consumir por usuario**.
- `down` protegido: bloquea las tablas y se niega a revertir si hay tokens o usuarios verificados
  (se perdería el estado de verificación); nunca usa `CASCADE`.

### Garantías de seguridad

- **Token**: 32 bytes del CSPRNG en base64url; 24 horas de validez calculadas con el reloj de
  PostgreSQL; un solo uso.
- **Consumo atómico**: `UPDATE ... WHERE consumed_at IS NULL AND expires_at > now() RETURNING user_id`;
  dos confirmaciones simultáneas del mismo token no pueden tener éxito ambas (probado con 10
  peticiones concurrentes).
- **Reenvío**: bloquea la fila del usuario (`FOR UPDATE`), respeta un enfriamiento de 60 s, elimina los
  tokens anteriores sin consumir e inserta el nuevo. Los enlaces anteriores quedan inservibles y
  solicitudes simultáneas no pueden dejar dos enlaces válidos.
- **Reenvío genérico**: `POST /api/auth/verification/resend` responde siempre 202
  `{ status: "accepted" }`, exista o no la cuenta y esté o no verificada, **antes** de hacer ningún
  trabajo; la consulta, el token y el envío ocurren en segundo plano. Ni el cuerpo, ni las cabeceras ni
  el tiempo de respuesta revelan si un correo está registrado. Un fallo en segundo plano solo se
  registra (código del error).
- **Login**: con la contraseña correcta y el correo sin verificar → 403 `EMAIL_NOT_VERIFIED`, sin
  sesión; con la contraseña incorrecta o una cuenta inexistente → 401 `INVALID_CREDENTIALS`. Solo
  quien conoce la contraseña ve la diferencia.
- **Barrera común**: `findValidByHash` exige `email_verified_at IS NOT NULL`, así que **toda ruta
  autenticada presente y futura** rechaza las sesiones de cuentas sin verificar.
- **Límites** (en PostgreSQL, compartidos entre instancias): reenvío 5/hora por IP y 3/hora por correo + IP; confirmación
  10/15 min por IP.

### Fallo del proveedor y política de reintentos

- El token se crea en la misma transacción que la cuenta y el correo se envía **después de confirmarla**.
  Si el proveedor falla, no se deshace nada: la cuenta existe sin verificar y el registro responde
  `emailSent: false`.
- **No hay reintentos automáticos** (evitan correos duplicados y tormentas contra un proveedor caído).
  La recuperación la inicia la persona con el reenvío, que invalida el token que nunca llegó. Tras un
  fallo hay que esperar el enfriamiento de 60 s.
- Cada envío tiene un tiempo límite de 10 s.
- Sin `RESEND_API_KEY` y `EMAIL_FROM` (solo se permite fuera de producción) no se envía nada, ni se
  hacen llamadas de red ni se escribe el mensaje en el log (contiene el enlace): se registra
  `verification_email_skipped` y el registro responde `emailSent: false`.

### Correo (Resend)

- `email/mailer.ts` define la interfaz `Mailer`; `email/resendMailer.ts` es el adaptador del SDK oficial
  `resend` (6.32.1). Los tests usan siempre un proveedor simulado o la red simulada.
- El SDK imprime con `console.error` el cuerpo de los errores de la API fuera de producción (puede
  contener direcciones de correo): el adaptador desactiva ese método y un test lo comprueba.
- Plantilla: `email/verificationEmail.ts` (HTML con tablas y estilos en línea, sin JavaScript, y
  versión de texto). El logotipo es opcional y se toma de `EMAIL_LOGO_URL` (URL pública https); sin él,
  la cabecera muestra el nombre de la marca como texto. No se usan imágenes locales.

### Fuera de alcance de esta etapa

- Cambio de correo electrónico (si se añade, deberá reiniciar la verificación).
- Registro "sin enumeración": el registro sigue respondiendo 409 `EMAIL_TAKEN` (riesgo aceptado). Ahora
  es posible responder siempre igual y avisar por correo a las cuentas existentes; requiere una plantilla
  de "ya tienes una cuenta" y es una decisión pendiente de aprobación.
- Recuperación de contraseña.

## Registros de entrenamiento (Fase 4)

Implementado en el código. La migración `1793500000000_create-training-logs` está aplicada en
`dogapp_dev` y en `dogapp_test`. La adaptación posterior de `training_logs` a los turnos (columnas
`exercise_id` y `shift`) depende de la migración `1793600000000_add-training-shifts`, aplicada en
`dogapp_dev` y en `dogapp_test` (igual que `1793700000000_unify-plan-across-shifts`; ver «Planificación
diaria por turnos» y `README.md`, «Migraciones»).

### Modelo de datos

- `training_logs`: `id uuid` (PK), `user_id` → `users` (CASCADE), `pet_id`, `exercise_id`, `level_id`,
  `shift` (nulable; ver más abajo), `trained_on date`, `score smallint` (CHECK 0–4), `notes` (CHECK ≤1.000
  caracteres), `created_at` y `updated_at` (este lo mantiene la aplicación, sin trigger).
- `exercise_id` se **deriva siempre del nivel** (`exercise_levels.exercise_id`) dentro de la propia
  sentencia SQL y se guarda; la FK compuesta `(level_id, exercise_id)` impide combinaciones
  ejercicio/nivel incoherentes. El cliente nunca envía un `exerciseId`. (Antes de la migración de turnos
  el ejercicio no se guardaba y se obtenía por `level_id`.)
- **Mascota y usuario**: `pets` recibe `UNIQUE (id, user_id)` (aditivo; las FK existentes siguen
  apuntando a `pets.id`) y `training_logs` referencia `(pet_id, user_id)` → `pets (id, user_id)` con
  `ON DELETE CASCADE`. La base de datos impide asociar una sesión a la mascota de otra persona, y la
  FK compuesta usa las dos columnas, así que una combinación de claves incorrecta no puede borrar ni
  alterar sesiones ajenas.
- **Nivel**: FK compuesta `(level_id, exercise_id)` → `exercise_levels (id, exercise_id)` con
  `ON DELETE NO ACTION` (sin cascada); sustituye a la FK simple de `level_id` de la migración original,
  con el mismo comportamiento de bloqueo. Se eligió `NO ACTION` y no `RESTRICT` porque al eliminar una
  cuenta PostgreSQL borra en cascada sus sesiones, mascotas y ejercicios en la misma sentencia y
  `NO ACTION` comprueba al final de ella.
- La base de datos **no** comprueba que el nivel sea accesible para el usuario (predefinido o de un
  ejercicio propio) ni el intervalo de fechas (depende del reloj): lo hace el repositorio.
- **Sin turno, sin restricción de unicidad por día**: se permiten varias sesiones sin turno (`shift` nulo)
  de la misma mascota, ejercicio y nivel el mismo día. Las sesiones **con turno** tienen una sola
  puntuación por mascota, ejercicio, fecha y turno (índice único parcial; ver «Planificación diaria por
  turnos»).
- Índices: historial por usuario `(user_id, trained_on DESC, created_at DESC, id DESC)`, por mascota
  `(pet_id, user_id, trained_on DESC)` y por nivel `(level_id)`; y, desde la migración de turnos, el
  índice único parcial de las sesiones con turno, uno por `(pet_id, trained_on, shift)` y otro por
  `(pet_id, exercise_id, trained_on DESC, created_at DESC)` para el último nivel utilizado.

### Reglas

- **Puntuación** (entero 0–4): 0 no lo consigue, incluso con ayuda; 1 necesita mucha ayuda; 2 necesita
  ayuda parcial; 3 casi siempre lo consigue, con algunos fallos; 4 cumple el criterio de éxito del
  nivel. La interfaz muestra las descripciones. **La ausencia de sesión no equivale a 0**: no se
  generan sesiones ni ceros para los días sin entrenamiento, y el formulario no preselecciona ninguna
  puntuación.
- **Fechas**: día de calendario `YYYY-MM-DD` en `Europe/Madrid`, de hace 30 días a hoy, ambos
  incluidos; sin futuras. Se valida en el servidor al crear **y al editar** (`trainedOn` de
  `trainingLogInputSchema`). La lógica está en `shared/src/trainingDates.ts`
  (`calendarDateInMadrid`, `trainingDateRange`, aritmética de calendario sin conversión a UTC), probada
  con los cambios de hora de marzo y octubre.
- **Edición de sesiones antiguas**: el alta exige el intervalo (`trainingLogInputSchema`). En `PUT` el
  esquema (`trainingLogEditSchema`) solo valida el formato de la fecha, y la ruta lee la fecha guardada
  de la base de datos: si la enviada es **igual**, se acepta aunque tenga más de 30 días (se pueden
  corregir puntuación y observaciones sin falsear el día); si **cambia**, debe estar entre hoy y hace 30
  días (`trainingDateIssue`), con 400 `VALIDATION_ERROR` en `trainedOn` si no. Además el `UPDATE` repite
  la regla de forma atómica (`trained_on = $fecha OR $fecha BETWEEN min AND max`), así que una escritura
  concurrente no puede saltarse el intervalo.
- **Observaciones**: opcionales, hasta 1.000 caracteres; no se escriben nunca en los registros de
  seguridad.

### Autorización y aislamiento

- Toda ruta pasa por `requireAuth`; las que cambian estado, además por `requireCsrf`, `requireJson` y
  `withValidatedBody` (esquema estricto sin `userId` ni `exerciseId`), con `Origin` exacto global y
  `Cache-Control: no-store`. El usuario sale siempre de `getAuthContext(res).user.id`.
- Crear: un único `INSERT ... SELECT` que solo escribe si la mascota es del usuario y el nivel
  pertenece a un ejercicio predefinido o propio; toma `exercise_id` del nivel, no informa `shift` (la
  sesión queda sin turno) y no admite `shift` ni `exerciseId` en el cuerpo. Editar: un único
  `UPDATE ... FROM` que exige sesión y usuario, mascota del usuario y nivel accesible, y que mantiene
  `exercise_id` igual al del nivel. Listar, consultar y eliminar filtran por `user_id`.
- **Sesiones con turno** (`shift` no nulo): solo se pueden cambiar el nivel (del **mismo** ejercicio), la
  puntuación y las observaciones. Mascota, fecha, turno y ejercicio son inmutables: la ruta responde
  `400 VALIDATION_ERROR` con el campo afectado (`petId`, `trainedOn` o `levelId`; un nivel inexistente o
  privado ajeno es `404`), el cuerpo no puede traer `shift` ni `exerciseId`, y el `UPDATE` repite la
  regla de forma atómica (el turno nunca figura en el `SET`). Las sesiones sin turno conservan las
  reglas anteriores, incluida la edición de la fecha dentro del intervalo.
- Una sesión, mascota, nivel o ejercicio inexistente o ajeno responde el mismo `404 NOT_FOUND` con el
  mismo cuerpo. Filtrar el listado por una mascota o un ejercicio no accesibles también es 404.

### API (`/api/training-logs`)

| Método y ruta                   | Resultado                                                                   |
| ------------------------------- | --------------------------------------------------------------------------- |
| `POST /api/training-logs`       | 201 `{ trainingLog }`; 400 validación; 404 mascota o nivel no accesibles    |
| `GET /api/training-logs`        | 200 `{ trainingLogs, nextCursor }`; 400 parámetros; 404 filtro no accesible |
| `GET /api/training-logs/:id`    | 200 `{ trainingLog }`; 404                                                  |
| `PUT /api/training-logs/:id`    | 200 `{ trainingLog }`; 400; 404 (sesión, mascota o nivel no accesibles)     |
| `DELETE /api/training-logs/:id` | 204; 404 (borrado libre de cualquier registro propio; ver más abajo)        |

Cuerpo de alta y edición: `{ petId, levelId, trainedOn, score, notes? }`. Respuesta: `{ id, petId,
petName, exerciseId, exerciseName, levelId, difficulty, shift, trainedOn, score, notes, createdAt,
updatedAt }` (nunca el propietario; `shift` es `casa`, `manana`, `tarde`, `noche` o `null` para las
sesiones sin turno). Filtros de `GET`: `petId`, `exerciseId`, `shift` (solo ese turno; sin él se listan
también las sesiones sin turno; no hay forma de filtrar solo las «sin turno»), `from`, `to` (inclusivos,
solo de formato: el historial puede ser más antiguo que 30 días), `limit` (1–50, por defecto 20) y
`cursor`. La interfaz del historial ofrece el filtro por turno (no el de «solo sin turno»).

**Paginación por cursor** (keyset) con el orden estable `trained_on DESC, created_at DESC, id DESC`: el
cursor es opaco (JSON en base64url, validado con Zod; uno manipulado da 400) y lleva `created_at` con
microsegundos, porque un `Date` de JavaScript los perdería y la comparación de filas omitiría o repetiría
resultados. Se piden `limit + 1` filas para saber si hay página siguiente.

### Integridad del catálogo y de las mascotas

- **Eliminar un ejercicio personalizado** con sesiones en alguno de sus niveles → `409 EXERCISE_IN_USE`
  (la FK sin cascada rechaza el borrado en cascada de los niveles; una sola sentencia atómica). No se
  archiva ni se borra ninguna sesión.
- **Editar un ejercicio** (`PUT /api/exercises/:id`): los niveles presentes conservan su `id`
  (`INSERT ... ON CONFLICT (exercise_id, difficulty) DO UPDATE`). Si el cuerpo **omite** un nivel que
  tiene sesiones, se rechaza **toda** la edición con `409 EXERCISE_IN_USE` y no se cambia nada (la
  comprobación va dentro de la transacción, con la fila del ejercicio bloqueada; si una sesión se crea
  justo después, la FK es la última barrera y el error 23503 se traduce al mismo 409). Los niveles sin
  sesiones se siguen pudiendo quitar.
- **Eliminar una mascota**: borrado físico como antes; sus sesiones se eliminan en cascada. La interfaz
  lo avisa expresamente antes de confirmar.
- Los errores de SQL nunca llegan al cliente (500 genérico).

### Interfaz

`/app/historial` (listado paginado con «Cargar más sesiones» y filtros por mascota, ejercicio, turno y
rango de fechas, con la etiqueta de turno en cada sesión), `/app/historial/nueva` (admite `?mascota=` y
`?ejercicio=` para preseleccionar), `/app/historial/:logId` (con su etiqueta de turno) y
`/app/historial/:logId/editar` (en una sesión con turno solo se pueden cambiar nivel, puntuación y
observaciones; mascota, ejercicio y fecha aparecen bloqueados). El historial también aparece en la ficha de
cada mascota y de cada ejercicio (componente `TrainingHistory`). `apiCall` incorpora un resultado
`conflict` (409 con `conflictCode`) que solo usa el catálogo de ejercicios; el significado de `limit`
no cambia.

### Pruebas

Unitarias (`npm test`): esquemas y fechas (`shared`), rutas con repositorio simulado, SQL del
repositorio con base simulada, cursor, migraciones (lectura del SQL) y pantallas (los tests del cliente
también se ejecutan con este comando). De integración
(`trainingLogs.int.test.ts`: aislamiento, FK, cascadas, paginación, `EXERCISE_IN_USE`, registros con y
sin turno): se ejecutan contra `dogapp_test` con `npm run test:int`. Ten en cuenta que `test:int` aplica
las migraciones pendientes y vacía las tablas de `dogapp_test` (ver `README.md`); nunca se ejecuta contra
`dogapp_dev` y exige una base desechable marcada (ver «Protección de la base de pruebas»). Las pruebas de la
planificación diaria se describen en «Planificación diaria por turnos».

## Planificación diaria por turnos

**Estado: backend, editor del plan y pantalla «Entrenar» implementados, probados con tests unitarios y verificados a mano en un navegador real (E8, 4 de noviembre de 2026; ver «Verificación manual (E8)»).** Existen
los contratos compartidos, las migraciones, el repositorio y las rutas del plan, la vista diaria y la
puntuación idempotente, y los turnos se crean al dar de alta una mascota. En el cliente existen el **editor
del plan** (ver «Editor del plan (cliente)», que usa `services/plan.ts`) y la pantalla **«Entrenar»** (ver
«Pantalla «Entrenar» (cliente)», que usa `services/day.ts`). Ver «Pendiente (no implementado)».

**Estado de las bases de datos:** `dogapp_dev` y `dogapp_test` tienen aplicadas las migraciones
`add-training-shifts` y `unify-plan-across-shifts` (`dogapp_dev` desde el 4 de noviembre de 2026, tras una
copia de seguridad y un ensayo con sus datos en `dogapp_test`). Los registros anteriores a los turnos
conservan sus datos con `shift = NULL`. Con planes o puntuaciones por turno ya creados, el `down` de
`add-training-shifts` se niega a revertir; la vía de retorno es una copia de seguridad.
`dogapp_test` se recreó el 4 de noviembre de 2026: se vació su esquema `public` y se reaplicaron desde cero
las 8 migraciones, de modo que ya no contiene la copia de los datos de desarrollo que tuvo antes; está
marcada como base desechable (ver «Protección de la base de pruebas»).

### Modelo del plan

Cada mascota tiene **un único plan**: una lista ordenada de **hasta 30 ejercicios**, común a los cuatro
turnos (`casa`, `manana`, `tarde`, `noche`, siempre en ese orden). Un ejercicio se añade una vez y
aparece en los cuatro turnos, en el mismo orden. Lo único propio de cada turno es su **estado** (activo o
no) y sus **puntuaciones**, que son independientes entre turnos.

- Desactivar un turno **no borra** el plan ni sus registros: solo impide guardar nuevas puntuaciones en él.
- Quitar un ejercicio del plan **no borra** sus registros: el plan es solo configuración.
- Sin registro no hay puntuación: nunca se crean ceros ni registros al consultar una pantalla.

### Modelo de datos

Migraciones `1793600000000_add-training-shifts` (tablas y ampliación de `training_logs`) y
`1793700000000_unify-plan-across-shifts` (plan común).

- `casa` es el contexto doméstico, sin hora. Los turnos se restringen con `CHECK` en las tablas que los
  usan.
- `pet_training_shifts`: un turno por mascota. PK `(pet_id, shift)`, columna `enabled` (booleano
  obligatorio, `true` por defecto) y `updated_at`. FK compuesta `(pet_id, user_id)` →
  `pets (id, user_id)` con `ON DELETE CASCADE` (la propiedad de la mascota la garantiza la base de
  datos). La migración creó los cuatro turnos activos para las mascotas que ya existían, y las mascotas
  nuevas los reciben al darse de alta: `petRepository.create` los inserta en la misma sentencia que la
  mascota (si se alcanza el límite de mascotas no se inserta nada). Si faltara una fila de turno, las
  lecturas lo tratan como activo.
- `pet_plan_items`: el plan común (`id`, `user_id`, `pet_id`, `exercise_id`, `position`, `created_at`;
  **sin columna `shift`**). Restricciones:
  - `UNIQUE (pet_id, exercise_id)`: un ejercicio una sola vez por mascota.
  - `CHECK (position BETWEEN 0 AND 29)` y `UNIQUE (pet_id, position)` **diferible**
    (`DEFERRABLE INITIALLY DEFERRED`): refuerzan en la base de datos el máximo de 30 ejercicios y permiten
    permutar posiciones dentro de una transacción. Al ser diferible no puede ser árbitro de
    `ON CONFLICT`, que usa `(pet_id, exercise_id)`.
  - FK compuesta `(pet_id, user_id)` a `pets` y FK a `exercises`, ambas `ON DELETE CASCADE`.
  - La base de datos no puede comprobar que el ejercicio sea accesible para el usuario (predefinido o
    propio): lo hace el repositorio.
- **Sin relación entre el plan y `training_logs`**: quitar un ejercicio del plan, desactivar un turno o
  eliminar un ejercicio que solo está en planes no toca el historial. Un ejercicio con registros sigue sin
  poder eliminarse (`EXERCISE_IN_USE`). Eliminar una mascota elimina también su plan, sus turnos y sus
  registros (cascada).
- `training_logs`: columna `exercise_id` (rellenada desde `exercise_levels` y obligatoria), FK compuesta
  `(level_id, exercise_id)` y columna `shift` **nulable**. Los registros existentes conservaron todos sus
  datos con `shift = NULL` («sin turno»); a ninguno se le asignó un turno.
- **Índice único parcial** `training_logs_shift_slot_key` sobre `(pet_id, exercise_id, trained_on, shift)`
  `WHERE shift IS NOT NULL`: una sola puntuación por mascota, ejercicio, fecha y turno, y el mismo
  ejercicio puede puntuarse en varios turnos del mismo día. No afecta a los registros sin turno. Es el
  árbitro del `INSERT … ON CONFLICT … DO UPDATE` de la puntuación.
- **Unificación del plan (`unify-plan-across-shifts`)**: la migración transformó las listas por turno que
  pudieran existir en una lista común. Un ejercicio presente en varios turnos queda una sola vez; el orden
  común sale de la posición mínima que tenía en cualquiera de ellos (empates: turno anterior, `created_at`,
  `id`) y se renumera de 0 a n-1. Si una mascota tuviera más de 30 ejercicios **distintos** entre todos sus
  turnos, la migración **falla sin cambiar nada** (es transaccional). **Información que se pierde y no se
  recupera al revertir:** en qué turnos concretos estaba cada ejercicio, el orden propio de cada turno y los
  ids de las filas duplicadas. Es configuración, no historial: no toca `training_logs` ni
  `pet_training_shifts`.
- **`down` protegido y aproximado**: `add-training-shifts` bloquea las tablas y se niega a revertir si hay
  elementos de plan, turnos desactivados o registros con turno; `unify-plan-across-shifts` no destruye
  datos, pero la reversión es **aproximada**: copia la lista común, con su orden, a los cuatro turnos.
  Ninguna usa `CASCADE`.

### Contratos compartidos

`shared/src/trainingShifts.ts` (turnos, etiquetas y esquema) y `shared/src/trainingPlan.ts`. Todos los
objetos de petición son estrictos (sin `userId`).

- **Reemplazo del plan** (`trainingPlanInputSchema`): `{ exerciseIds, shifts: [{ shift, enabled }] }`.
  `exerciseIds` es la lista común, ordenada, de **como máximo 30** UUID sin repetir; `shifts` incluye los
  cuatro turnos exactamente una vez (en cualquier orden en la petición; se devuelven siempre en el orden
  de presentación).
- **Plan de una mascota** (`{ plan: { shifts, items } }`): los cuatro turnos con su estado y
  `items: [{ id, position, exercise }]`, comunes a los cuatro.
- **Vista diaria** (`{ day }`): `date`, los cuatro turnos en orden (cada uno con `enabled` y sus `entries`
  `{ exercise, planned, suggestedLevelId, log }`) y `legacyLogs` (registros del día sin turno). `log` es
  `null` si el ejercicio está sin puntuar (nunca un 0 implícito).
- **Puntuación** (`{ levelId, score, notes? }`): mascota, fecha, turno y ejercicio van en la ruta y no se
  pueden cambiar.
- **Registros**: `trainingLogSchema` incluye `shift` (turno o `null`); `shiftTrainingLogSchema` (turno
  obligatorio) y `legacyTrainingLogSchema` (siempre `null`) lo especializan.
- **Errores 409**: `SHIFT_DISABLED`, `EXERCISE_NOT_IN_PLAN` y `PLAN_LIMIT_REACHED`. No hay evento de
  seguridad `plan_limit_reached`.

### API

Todas exigen sesión (401) y devuelven el mismo 404 para una mascota inexistente o ajena. Las que cambian
estado exigen además CSRF (403), JSON (415, salvo el `DELETE`, que no lleva cuerpo) y `Origin` exacto. El
usuario sale siempre de la sesión.

| Método y ruta                                                           | Resultado                                                                                       |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `GET /api/pets/:petId/plan`                                             | 200 `{ plan }`; 404                                                                             |
| `PUT /api/pets/:petId/plan`                                             | 200 `{ plan }`; 400 validación; 404 mascota o ejercicio no accesibles; 409 `PLAN_LIMIT_REACHED` |
| `GET /api/pets/:petId/day?date=YYYY-MM-DD`                              | 200 `{ day }`; 400 fecha inválida; 404                                                          |
| `PUT /api/pets/:petId/day/:date/shifts/:shift/exercises/:exerciseId`    | 200 `{ trainingLog }`; 400; 404; 409 `SHIFT_DISABLED` o `EXERCISE_NOT_IN_PLAN`                  |
| `DELETE /api/pets/:petId/day/:date/shifts/:shift/exercises/:exerciseId` | 204; 400; 404; 409 `SHIFT_DISABLED` o `EXERCISE_NOT_IN_PLAN`                                    |

- **`PUT …/plan`** reemplaza el plan completo en una transacción: bloquea la fila de la mascota
  (`FOR UPDATE`), comprueba con `FOR KEY SHARE` que cada ejercicio es predefinido o propio, actualiza el
  estado de los cuatro turnos (`updated_at` solo cambia si el estado cambia), inserta o reordena la lista
  común con `ON CONFLICT (pet_id, exercise_id)` (los elementos que se conservan mantienen su `id`) y borra
  del plan lo que ya no figura, sin tocar `training_logs`. Más de 30 ejercicios devuelve 409
  `PLAN_LIMIT_REACHED` (y solo si ese es el único problema del cuerpo; si no, 400). `GET …/plan` lee turnos
  y lista en una instantánea `REPEATABLE READ` de solo lectura.
- **`GET …/day`** es de solo lectura y no crea registros. `date` es opcional (por defecto, hoy en
  `Europe/Madrid`) y admite cualquier fecha real: el intervalo de 30 días solo restringe la escritura. En
  cada uno de los cuatro turnos aparecen **los mismos ejercicios del plan común y en el mismo orden**
  (`planned: true`); un turno desactivado se devuelve igualmente, con `enabled: false`, sus ejercicios y
  sus registros del día. Después de los del plan, por `created_at` e `id`, aparecen los ejercicios
  **retirados del plan que tienen registro de ese turno en la fecha** (`planned: false`, siempre con su
  `log`), solo en los turnos donde se puntuaron. `suggestedLevelId` es el nivel del último registro de la
  mascota con ese ejercicio, de cualquier fecha o turno (incluidos los registros sin turno). Los registros
  sin turno del día van aparte, en `legacyLogs`, y nunca cuentan como puntuación de un turno.
- **`PUT …/shifts/:shift/exercises/:exerciseId`** puntúa un ejercicio en un turno y fecha de forma
  **idempotente**: crea el registro o actualiza el de esa mascota, ejercicio, fecha y turno, con
  `INSERT … ON CONFLICT (pet_id, exercise_id, trained_on, shift) WHERE shift IS NOT NULL DO UPDATE`; solo
  cambian nivel, puntuación y observaciones, y la fila conserva su `id` y su fecha de creación. No toca
  los registros de otros turnos, de otras fechas ni los sin turno. Solo escribe si la mascota es del
  usuario, el ejercicio y el nivel son accesibles, el nivel es del ejercicio, el turno está **activo** y el
  ejercicio está **en el plan común**. Orden de las comprobaciones: sesión (401), CSRF (403), JSON (415),
  ruta y cuerpo (400; un `petId` o `exerciseId` mal formado es 404), intervalo de fechas de hoy a hace 30
  días (400), mascota (404), ejercicio y nivel (404), nivel de otro ejercicio (400 sobre `levelId`),
  turno desactivado (409 `SHIFT_DISABLED`, que se informa antes que un ejercicio fuera del plan) y
  ejercicio fuera del plan (409 `EXERCISE_NOT_IN_PLAN`). Toma `FOR SHARE` sobre la fila de la mascota,
  que coincide con el `FOR UPDATE` de `PUT …/plan`: un cambio de plan en curso termina antes de puntuar
  y la puntuación ve siempre el plan definitivo.
- **`DELETE …/shifts/:shift/exercises/:exerciseId`** quita la puntuación de un ejercicio en un turno y fecha
  (es el borrado de «Entrenar») con las **mismas reglas que el `PUT`**, salvo lo que depende del cuerpo (no
  hay nivel ni JSON). Orden de las comprobaciones: sesión (401), CSRF (403), ruta (400 para fecha o turno mal
  formados; un `petId` o `exerciseId` mal formado es 404), intervalo de fechas de hoy a hace 30 días (400,
  con el mismo mensaje que el `PUT`) y, ya con la base de datos y en una sola transacción: mascota (404),
  ejercicio accesible (404), turno desactivado (409 `SHIFT_DISABLED`, que se informa antes que un ejercicio
  fuera del plan), ejercicio fuera del plan (409 `EXERCISE_NOT_IN_PLAN`) y, por último, puntuación
  inexistente en ese turno y fecha (404 «Puntuación no encontrada»). Toma el mismo `FOR SHARE` sobre la fila
  de la mascota que el `PUT` (coincide con el `FOR UPDATE` de `PUT …/plan`). Responde 204 sin cuerpo.
  Implementado en `planRepository.deleteScore` (resultado `{ removed: true }` o `{ removed: false, reason }`
  con `pet_not_found`, `exercise_not_found`, `shift_disabled`, `exercise_not_in_plan` o `score_not_found`).
  El `DELETE` solo borra la fila de **esa mascota, ejercicio, fecha y turno** (`shift = $5`, igualdad
  estricta): nunca otros turnos, otras fechas ni registros sin turno, y no toca el plan ni los turnos.
- **Borrado en «Entrenar» y en el Historial, dos rutas distintas**: «Quitar puntuación» de «Entrenar» usa
  este `DELETE` específico (cliente: `removeScore` en `services/day.ts`), de modo que el servidor aplica la
  regla de turno activo, ejercicio en el plan y fechas, y ya no depende solo de la interfaz. El **Historial
  conserva `DELETE /api/training-logs/:id`**, que es deliberadamente **libre**: borra cualquier registro
  propio (con o sin turno), **independientemente de su fecha, de que el turno esté activo o de que el
  ejercicio siga en el plan**; solo exige que el registro sea de la persona autenticada (404 si no, igual
  que si no existe). Es decisión del proyecto: permite limpiar puntuaciones antiguas o de ejercicios
  retirados, en coherencia con que esos registros se puedan editar desde el Historial.
- **Historial y ejercicios retirados**: las puntuaciones de un ejercicio que ya no está en el plan no se
  pueden crear ni quitar desde «Entrenar», pero se conservan y se pueden editar y eliminar desde el
  Historial (`PUT` y `DELETE /api/training-logs/:id`). Las sesiones con turno mantienen sus reglas de
  edición (solo se cambian nivel, puntuación y observaciones).

### Editor del plan (cliente)

Ruta `/app/mascotas/:petId/plan` (zona privada, tras `RequireAuth` y dentro de `AppShell`), a la que se
llega con «Editar plan» desde la ficha de cada mascota. `PlanEditorPage` carga la mascota (`getPet`), el
plan (`getPlan`) y el catálogo (`listExercises`) con `useRemote`, y edita un **borrador local**; un único
`PUT /api/pets/:petId/plan` (`replacePlan`) lo envía entero y la respuesta del servidor pasa a ser el plan
guardado.

- **Lógica** (`lib/planEdit.ts`, funciones puras e inmutables): `toDraft`, `addExercise` (al final, sin
  duplicados y sin pasar de 30), `removeExercise`, `moveUp`, `moveDown`, `setShiftEnabled`, `toInput` e
  `isDirty`. Las reglas de validación siguen siendo las de los esquemas compartidos, que el servidor
  vuelve a aplicar.
- **Componentes** (`components/plan/`, `ShiftToggle`): `ShiftToggles` (cuatro interruptores en orden fijo),
  `PlanList` (Subir, Bajar y Quitar; anuncios de posición y gestión del foco) y `ExercisePicker` (ejercicios
  que aún no están en el plan, con búsqueda por nombre, categoría y dificultad; límite de 30).
- **Errores de guardado**: 409 `PLAN_LIMIT_REACHED` (límite de 30), 404 (la mascota o un ejercicio ya no
  están disponibles; ofrece recargar y avisa de que se pierden los cambios), 400, error de red (el
  borrador se conserva para reintentar) y 401/403 (se vuelve a comprobar la sesión; esto sustituye la
  pantalla por «Comprobando tu sesión…», así que en ese caso el borrador se pierde).

#### Router y protección de cambios sin guardar

El cliente usa un **router de datos**: `main.tsx` crea `createBrowserRouter([{ path: '*', element: <App /> }])`
a nivel de módulo y lo monta con `RouterProvider`; `App.tsx` conserva sus `<Routes>` como rutas
descendientes, de modo que las URLs no cambian. Los tests usan `createMemoryRouter` en `testing/helpers.tsx`
(`renderApp` mantiene su firma; `renderRoutes` permite rutas propias y devuelve el router). Se hizo para poder
usar `useBlocker`, que un `BrowserRouter` no admite.

`useUnsavedChangesGuard(dirty)` (`lib/`) combina tres mecanismos con un único aviso («Seguir editando» /
«Salir sin guardar»):

- `useBlocker`: enlaces, Atrás/Adelante y `navigate()`, solo si cambia la ruta o la consulta.
  «Seguir editando» es `blocker.reset()` y «Salir sin guardar», `blocker.proceed()`.
- `useBeforeUnload`: recarga, cierre de pestaña y salida a otro sitio, con el aviso propio del navegador
  (su texto no se puede personalizar).
- **Cierre de sesión**: `useSignOut` no puede apoyarse en `useBlocker`, porque primero cierra la sesión en el
  servidor y después navega. Por eso la pantalla se registra en un contexto compartido
  (`lib/unsavedChanges.tsx`, proveedor en `AppShell`): `useSignOut` pregunta con `confirmLeave()` antes de
  llamar a `signOut()`, y solo tras un cierre confirmado llama a `release()` para que el propio guardián no
  bloquee el `navigate('/login')` posterior. Fuera del proveedor (pantallas públicas) no hace nada.

**Coherencia con el estado de la pantalla.** `dirty` es el estado del render, pero el cierre de sesión, `useBlocker` y
`beforeunload` lo consultan después, desde eventos. Antes se publicaba en un `useEffect` (y `useBlocker` registra
su función en otro `useEffect`): los efectos pasivos de una actualización que llega tras un `await`, como «Plan
guardado», se ejecutan en una tarea posterior al commit. En ese intervalo la pantalla ya estaba limpia pero la
protección creía que había cambios, así que un clic en «Cerrar sesión» o en un enlace abría un aviso que el propio
efecto cancelaba después con `false`; `useSignOut` lo leía como «quedarse» y no cerraba la sesión (fallo
intermitente del test «tras guardar, cerrar la sesión ya no pregunta»). Ahora `active` se guarda en `activeRef` y
se registra en un `useLayoutEffect`, que se ejecuta de forma síncrona dentro del commit; `shouldBlock` y el
`beforeunload` son funciones estables que leen `activeRef` al decidir. La protección con cambios reales no cambia.
Pruebas: `lib/useUnsavedChangesGuard.test.tsx` (reacciona en la microtarea posterior al commit, el instante exacto del
fallo; falla siempre sin la corrección) y el bloque «protección de la salida justo tras guardar» de
`pages/PlanEditorPage.test.tsx`. Verificado también en Chrome real: sin la corrección, tras guardar, cerrar sesión y
navegar no hacían nada en 20 de 20 intentos; con ella, funcionan 20 de 20, y con cambios pendientes el aviso sigue
apareciendo. Una persona no puede hacer clic en ese intervalo (dura una tarea del navegador); sí lo pueden hacer
automatismos o la doble activación.

**Aviso de salida** (`components/UnsavedChangesDialog.tsx`, reutilizado por el editor del plan y por
«Entrenar»; sus textos se personalizan con las props opcionales `title`, `description`, `stayLabel` y
`leaveLabel`, y los predeterminados son los del editor del plan): diálogo modal (`role="alertdialog"`,
`aria-modal="true"`) pintado en un portal de `<body>`. Mientras está abierto, el resto de hijos de `<body>`
quedan `inert`; el foco entra en «Seguir editando», Tab y Mayús+Tab circulan solo por el diálogo, Escape
equivale a «Seguir editando», y al cerrarse se quita `inert` y el foco vuelve al elemento que lo tenía
(el enlace pulsado o el botón de cerrar sesión, si siguen en el documento). Si los cambios desaparecen con
el aviso abierto (se guarda, se descarta o se deshacen a mano), el aviso se cierra solo y la navegación
detenida se cancela con `blocker.reset()`: se permanece en la página, nunca se navega sin una decisión.

Limitaciones: la protección se ha probado con tests en jsdom y se verificó a mano en un navegador real (ver
«Verificación manual (E8)»); no consta verificación con lectores de pantalla. jsdom no aplica
`inert` ni el orden real de tabulación, así que el atributo `inert` y la trampa de foco se comprueban por
su efecto en el DOM, no por el comportamiento del navegador; los tests no cubren el aviso de
`beforeunload`, el parpadeo de la URL al bloquear Atrás/Adelante ni los lectores de pantalla (el aviso de
recarga y Atrás se comprobaron a mano en el editor del plan; del parpadeo de la URL y de los lectores de
pantalla no consta verificación). Una sesión
caducada al guardar (401) pierde el borrador, como se indica arriba. El guardado sustituye el plan
entero (el último que guarda gana) y no hay control de concurrencia entre pestañas ni dispositivos.

### Pantalla «Entrenar» (cliente)

Rutas (zona privada, tras `RequireAuth` y dentro de `AppShell`, sin comprobaciones de sesión propias):
`/app/entrenar` (`TrainingPetSelectPage`: elegir mascota, también si solo hay una; estados de carga,
error con «Reintentar» y vacío con acceso a añadir una mascota) y `/app/entrenar/:petId/:fecha?`
(`TrainingDayPage`). La fecha es opcional en **una sola ruta** para que cambiar de día no desmonte la
pantalla. Accesos: entrada «Entrenar» del menú (activa en cualquiera de sus rutas) y botón «Entrenar» en
la ficha de la mascota. No hay mascota activa persistente: la mascota y la fecha viven solo en la URL.

- **Fechas** (`lib/trainingDate.ts`, sobre las utilidades de `shared/src/trainingDates.ts`): todo se
  calcula en `Europe/Madrid` a partir de un instante recibido por parámetro, nunca con la zona del
  navegador. `resolveRouteDate` decide qué se muestra: sin fecha, hoy; fecha de hoy a 30 días atrás, esa
  fecha; cualquier otra (inválida, futura o anterior) se sustituye por hoy con `replace`. El instante de
  referencia (la hora del navegador, leída con `new Date()`) **se renueva al cambiar de mascota, al cambiar
  de fecha y al pulsar «Recargar el día»**; entre esos sucesos se mantiene, aunque pase la medianoche. Las
  dos primeras renovaciones vuelven a resolver la fecha de la ruta; la recarga solo recalcula qué fechas
  son editables y los límites del navegador de fechas, sin cambiar la fecha mostrada. El turno inicial
  (`initialShift`) es el del momento si se ve hoy (mañana 06:00–12:00, tarde 12:00–20:00, noche
  20:00–06:00, con el límite inicial incluido) y Casa en otros días; Casa nunca se elige por la hora.
- **Borradores** (`lib/trainingDayEdit.ts`, funciones puras e inmutables): el estado es el día de la API
  más un mapa de borradores por tarjeta (`turno:ejercicio`) que guarda **solo** los que difieren de lo
  guardado, de modo que «hay cambios» es «el mapa no está vacío». El valor inicial de una tarjeta es el
  registro; si no existe, el último nivel usado (`suggestedLevelId`) sin puntuar; si tampoco, sin nivel. Un
  0 es una puntuación válida y «sin puntuar» (`null`) nunca se convierte en 0. `lib/trainingDaySave.ts`
  añade lo necesario para guardar en paralelo: `applySavedLogKeepingNewerDraft` (aplica el registro
  devuelto y conserva lo escrito después de enviar), `hasEditableChanges` y `pruneUneditableDrafts`.
- **Componentes** (`components/training/`): `DayNavigator` (anterior, siguiente y «Hoy», dentro del
  intervalo; sin región `aria-live` propia), `ShiftTabs` (patrón de pestañas con flechas, Inicio y Fin;
  un turno desactivado sigue siendo seleccionable y se indica con texto), `ExerciseScoreCard` (nivel,
  puntuación con `ScoreInput`, observaciones con contador, Guardar, Descartar y Quitar puntuación con
  confirmación; instrucciones y criterio de éxito en `<details>`), `ReadOnlyEntryCard` (ejercicio
  retirado con registro), `DisabledShiftEntryCard` (ejercicio del plan en un turno desactivado) y
  `LegacyLogsSection` (registros sin turno). Son de presentación: reciben los datos y avisan con callbacks.
- **Carga**: `useRemote` con la clave `mascota|fecha` pide `getDay`; una respuesta de otra clave o de una
  página desmontada se descarta, y mientras no coincida el estado es «cargando». Un 404 muestra «Mascota
  no encontrada» y un error de red permite reintentar. Los cuatro paneles de turno están siempre en el
  DOM (`hidden` los no seleccionados) para que los `aria-controls` de las pestañas apunten a elementos
  existentes. Turnos desactivados, ejercicios retirados y registros sin turno son de solo lectura.
- **Guardado**: cada tarjeta se guarda con su propia petición (`scoreExercise`), en paralelo con las
  demás; un conjunto de operaciones en curso por tarjeta evita los envíos duplicados y bloquea solo esa
  tarjeta. Al confirmarse, el registro devuelto se aplica con la forma funcional de `setState` y solo se
  retira el borrador de esa tarjeta si coincide con lo guardado: lo escrito mientras tanto y los demás
  borradores se conservan. No se recarga el día. Errores (el borrador siempre se conserva): 400 (datos no
  válidos), 401/403 (mensaje neutral y `refresh()` de la sesión; `apiCall` no los distingue), 404 y 409
  `SHIFT_DISABLED` / `EXERCISE_NOT_IN_PLAN` (ofrecen «Recargar el día», que conserva los borradores que
  siguen siendo editables y avisa de los que descarta) y error de red (reintento).
- **Quitar una puntuación**: solo en ejercicios del plan de turnos activos, con confirmación
  (`removeScore` de `services/day.ts`, que llama a `DELETE /api/pets/:petId/day/:date/shifts/:shift/exercises/:exerciseId`
  con la mascota, la fecha, el turno y el ejercicio de la tarjeta; ya no se usa `deleteTrainingLog`, que
  queda para el Historial). Si tiene éxito se aplica `applyDeletedLog` y se vuelve a pedir el día para
  recuperar el nivel sugerido, aplicándolo con `reloadDay` sobre el estado actual (sin pisar borradores).
  Si falla el borrado se conserva el registro; si falla solo la recarga, la puntuación sigue quitada y se
  avisa con una recarga manual. Errores: 404 (el registro o la mascota ya no están disponibles), 409
  `SHIFT_DISABLED` / `EXERCISE_NOT_IN_PLAN` y **400 por fecha fuera del intervalo** (hoy a 30 días atrás;
  p. ej. tras pasar la medianoche con la pantalla abierta): los tres con mensaje propio, que no invita a
  reintentar, y la opción «Recargar el día»; 401/403 con el mensaje neutral; cualquier otro, mensaje
  genérico con reintento. **«Recargar el día» renueva el instante de referencia de Madrid** (sin navegar
  ni cambiar la fecha mostrada) y recalcula si la fecha sigue siendo editable: si ya no lo es, todas las
  tarjetas pasan a solo lectura con un aviso, se descartan los borradores (ya no se pueden guardar) y se
  conservan los registros guardados; si lo sigue siendo, se conservan los borradores editables. El foco pasa al contenedor de la tarjeta al
  confirmar y termina en el selector de nivel (o en «Quitar puntuación» si falló).
- **Protección de cambios sin guardar**: `useUnsavedChangesGuard` admite un solo registro, así que la
  pantalla agrupa los borradores editables de todas las tarjetas y las operaciones en curso en un único
  «hay cambios». Protege cambio de fecha y de mascota, enlaces (incluido el del plan), Atrás/Adelante,
  cierre de sesión y recarga de la pestaña. El hook devuelve además `nextPath` para elegir el texto del
  aviso (`lib/unsavedChangesTexts.ts`: cambiar de día, de mascota, salir de «Entrenar», guardado en curso
  y borrado en curso). Cambiar de pestaña de turno no pregunta.
- **Anuncios**: una única región `aria-live="polite"` en la página (carga con la fecha, cambio de turno,
  inicio y fin del guardado, recargas). Los errores de las tarjetas los anuncia su propia alerta y la
  región no los repite.

Limitaciones: los controles de una tarjeta se bloquean mientras se guarda o se quita (comportamiento de
`ExerciseScoreCard`); el estado resiste cambios posteriores al envío, pero la interfaz no los permite.
Está probado con tests en jsdom y, además, verificado a mano en un navegador real (ver «Verificación manual
(E8)»). La verificación manual de E8 del 4 de noviembre de 2026 es **anterior** al `DELETE` específico de
«Quitar puntuación»; después, la persona responsable del proyecto **realizó y confirmó** la comprobación
manual de «Quitar puntuación» con ese endpoint y de «Recargar el día». El endpoint tiene además tests
unitarios y de integración contra PostgreSQL real (ver «Pruebas»). No consta verificación con lectores de
pantalla.

**Limitación: reloj del navegador y del servidor.** El cliente decide qué fechas son editables con la hora
del navegador (en `Europe/Madrid`), mientras que el servidor valida con la suya. Si ambos relojes difieren
(por ejemplo, un equipo con la hora mal ajustada), una fecha que el cliente considera editable puede ser
rechazada por el servidor con un 400 en el guardado o al quitar una puntuación. En ese caso se muestra el
aviso de fecha no disponible, pero «Recargar el día» no lo resuelve, porque recalcula con el mismo reloj del
navegador: el cliente seguiría ofreciendo la operación y el servidor volvería a rechazarla. No hay
sincronización de relojes ni temporizador que renueve la referencia por su cuenta (solo se renueva en los
tres sucesos indicados en «Fechas»); es una limitación conocida y aceptada, no un defecto de la validación,
que siempre se repite en el servidor.

### Pruebas

- **Unitarias** (`npm test`): contratos de `shared`, rutas con repositorio simulado
  (`plan.test.ts`, `day.test.ts`, `dayScore.test.ts`, que cubre también el `DELETE` específico), SQL del
  repositorio con base simulada (`planRepository.test.ts`, `planRepositoryScore.test.ts`,
  `planRepositoryDeleteScore.test.ts`, que comprueban que no se usa la columna `shift` en
  `pet_plan_items`), migraciones leyendo el SQL (`unifyPlanMigration.test.ts`) y los servicios y
  componentes del cliente.
- **Integración** (`npm run test:int`, solo contra `dogapp_test`): `planRepository.int.test.ts`,
  `dayScore.int.test.ts` y `unifyPlanMigration.int.test.ts`. Cubren, entre otros, los cuatro turnos con los
  mismos ejercicios y el mismo orden, la conservación del plan al desactivar un turno, la puntuación
  rechazada en un turno desactivado o con un ejercicio fuera del plan, puntuaciones independientes por
  turno, registros históricos y ejercicios retirados, idempotencia, intervalo de fechas y concurrencia con
  los cambios de plan. Cubren también el borrado de puntuaciones: `planRepository.deleteScore`
  (`planRepository.int.test.ts`, bloque `deleteScore`, 15 tests) y su ruta `DELETE …/shifts/:shift/exercises/:exerciseId`
  (`dayScore.int.test.ts`, bloque «quitar una puntuación», 17 tests): borrado de la celda propia, otros
  turnos, registros sin turno, otra fecha u otro ejercicio intactos, `SHIFT_DISABLED`,
  `EXERCISE_NOT_IN_PLAN`, 404 de puntuación inexistente, aislamiento entre personas, protecciones y fechas, y
  que el borrado libre del Historial (`DELETE /api/training-logs/:id`) sigue eliminando cualquier registro
  propio con independencia de su fecha, turno y plan.
- **Última validación unitaria (13 de noviembre de 2026): 2841 tests en 131 archivos, correctos** en 20 de 20 ejecuciones de la suite completa (10 con la CPU saturada a propósito); `typecheck`, `lint`, `format:check` y `build` sin errores. No se repitió la integración.
- **Validación anterior (4 de noviembre de 2026): 2328 tests unitarios correctos** (`npm test`, 98
  archivos) y `npm run build` correcto. Los 408 tests de integración de la validación del 3 de noviembre ya
  no son una referencia actual (ver la validación siguiente). Son cifras puntuales de esas ejecuciones, no
  una garantía actual: pueden cambiar con cualquier modificación posterior.
- **Validación de integración (4 de noviembre de 2026), contra PostgreSQL real (`dogapp_test`, recreada y
  marcada como desechable):** los **19 archivos** de integración se ejecutaron **individualmente**, siempre
  con `--project integration`: **440 tests superados y 0 fallidos**. **No se ha ejecutado una pasada completa
  de `npm run test:int`**, así que los 440 no proceden de una única ejecución.

  | Grupo                                                                                                                                                                                      | Archivos | Tests superados |
  | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------: | --------------: |
  | Primer grupo: `transaction`, `userRepository`, `sessionRepository`, `verificationTokenRepository`, `authService` y rutas `auth`, `authSession`, `verification`, `devMailbox` y `exercises` |       10 |             197 |
  | `verificationService`                                                                                                                                                                      |        1 |              23 |
  | `pets`                                                                                                                                                                                     |        1 |              22 |
  | `trainingLogs`                                                                                                                                                                             |        1 |              35 |
  | `testDatabase`                                                                                                                                                                             |        1 |               2 |
  | `usersSessionsSchema`                                                                                                                                                                      |        1 |              22 |
  | `emailVerificationMigration`                                                                                                                                                               |        1 |               9 |
  | `unifyPlanMigration`                                                                                                                                                                       |        1 |              27 |
  | **Total de los 17 archivos**                                                                                                                                                               |   **17** |         **337** |
  | `deleteScore` (`planRepository.int` y `dayScore.int`, 32 nuevos)                                                                                                                           |        2 |             103 |
  | **Total**                                                                                                                                                                                  |   **19** |         **440** |

  Tras esas ejecuciones, `dogapp_test` conserva la marca `dogapp-disposable-test-db`, las 8 migraciones
  aplicadas y en orden, las tablas de aplicación vacías y ninguna restricción temporal, tabla auxiliar ni
  conexión abierta. `dogapp_dev` no se modificó. Los tests de migración (`usersSessionsSchema`,
  `emailVerificationMigration`, `unifyPlanMigration`) revirtieron y reaplicaron migraciones en esa base sin
  incidencias.

- **«Entrenar»** (cliente): `trainingDate`, `trainingDayEdit` y `trainingDaySave` (lógica pura, incluidos
  los cambios de hora de Madrid), cada componente de `components/training/`, `TrainingDayPage` (carga,
  fechas, guardado, errores, borrado, foco, protección y anuncios, con servicios simulados y un reloj
  simulado), `TrainingPetSelectPage` y `TrainingRoutes` (rutas, sesión, menú, ficha y protección con la
  aplicación real sobre un router de datos en memoria).

### Verificación manual (E8)

El 4 de noviembre de 2026 la persona responsable del proyecto verificó a mano, en Chrome (vista de escritorio y
emulación de vista móvil mediante las herramientas de desarrollo de Chrome, sin teléfono físico) y contra
`dogapp_dev`, el inicio de sesión, el menú, «Mis mascotas», el editor del plan (carga, ejercicios,
turnos, aviso de cambios sin guardar y guardado), «Entrenar» (selector, pestañas, fechas, guardar, modificar
y quitar puntuaciones, turnos desactivados y ejercicios retirados) y el Historial. Resultado correcto, con
una incidencia cosmética (H1, ver «Pendiente»). Es una comprobación manual y no automatizada: no hay un
registro detallado caso por caso de las salidas protegidas de «Entrenar» (fecha, mascota, enlaces, Atrás y
recarga) y **no consta verificación con lectores de pantalla** (NVDA, Narrador) ni con zoom. Los límites de
jsdom descritos arriba (`inert`, orden de tabulación) solo se contrastaron de forma general en esa
comprobación manual.

### Protección de la base de pruebas

Los tests de integración vacían tablas y revierten migraciones, así que solo pueden ejecutarse contra una
base desechable. Medidas implementadas (`server/vitest.config.ts` y `server/src/testing/`):

- **Puerta explícita:** el proyecto `integration` de Vitest solo se registra si se pide por su nombre exacto
  (`--project integration`, que ya usa `npm run test:int`). `vitest run` a secas, con otro proyecto o con un
  patrón ejecuta solo las pruebas unitarias. Esto vale cuando Vitest se ejecuta desde `server/` (o con los
  scripts de npm, que ya fijan ese contexto), donde está `server/vitest.config.ts`: desde la raíz u otro
  directorio puede usarse otra configuración (o ninguna), así que no es equivalente. Las guardas de
  PostgreSQL son una segunda protección y no sustituyen la ejecución correcta de los comandos documentados.
- **Guardas** (`assertSafeTestDatabaseUrl` y `assertConnectedToTestDatabase`, que pasan por
  `openTestPool`, `migrateTestDatabase` y `resetTestDatabase`): la URL debe acabar en `_test` y no coincidir con
  `DATABASE_URL`, y la base **realmente conectada** debe llamarse `*_test` y llevar como comentario
  (`COMMENT ON DATABASE`) exactamente la marca `dogapp-disposable-test-db`, leída de la propia base con
  `shobj_description` (el comentario de una base es un objeto compartido: `obj_description` devolvería siempre
  `NULL`). Una base `*_test` sin marca, por ejemplo con una copia de datos reales, se rechaza antes de migrar,
  revertir o vaciar nada.
- **Validación:** tests unitarios con cliente simulado (marca ausente, vacía o con otras mayúsculas, espacios o
  texto extra; sin `TRUNCATE` si falla). Contra PostgreSQL real, el 4 de noviembre de 2026:
  `npm run migrate:up:test` fue rechazado por la guarda antes de migrar mientras la base no tenía marca; tras
  marcarla, la función real de la guarda la aceptó y se aplicaron las 8 migraciones. La primera versión de la guarda usaba
  `obj_description` y rechazaba también las bases marcadas; se detectó en esa validación y se corrigió.
- **Límites:** la marca la pone una persona; no impide que alguien marque a propósito una base con datos
  reales. Las dos bases están en el mismo servidor (`localhost:5432`) y no se ha configurado un rol de pruebas
  aislado, sin acceso a `dogapp_dev` (medida pendiente de decisión). `migrate:up` y `migrate:down` (sin `:test`) apuntan a `dogapp_dev` y no usan estas guardas.

### Pendiente (no implementado)

- Verificar «Entrenar» y el editor del plan con lectores de pantalla (NVDA, Narrador) y con zoom.
- ~~**H1 (cosmética):** la fecha de la barra superior se truncaba en vista móvil.~~ Resuelta: en móvil se muestra `formatTodayShort` («vie, 13 nov») y `formatToday` solo desde `sm`.
- Las dos tarjetas de solo lectura (`ReadOnlyEntryCard` y `DisabledShiftEntryCard`) tienen cierta duplicación.
- El bundle del cliente supera los 500 kB de los que avisa Vite (558 kB el 4 de noviembre de 2026).
- Ajustar los textos de borrado de mascota (también se elimina su plan) y de ejercicio (sale de los
  planes); hoy no los mencionan.
- Ejecutar una pasada completa de `npm run test:int` (los 19 archivos en una sola ejecución) contra la base
  `dogapp_test`: no consta que se haya hecho; los 19 archivos se ejecutaron por separado.
- `apiCall` agrupa 401 y 403 como «sin sesión»; «Entrenar» muestra un mensaje neutral para ambos.
- **[PROPUESTA]** Filtrar solo los registros «Sin turno» (hoy solo se ven al listar sin filtro de turno).
  No es un requisito acordado.

## Estadísticas (Fase 5, parcial)

**Estado:** backend y página `/app/estadisticas` implementados y probados con tests unitarios; la
agregación SQL se verificó con un test de integración contra `dogapp_test`. **No verificado a mano en un
navegador.** El Dashboard (`/app`) reutiliza esta misma API (últimos 30 días de la mascota elegida) para sus
tarjetas de actividad y progreso, y el listado del Historial para la actividad reciente. El resto de la Fase 5
(otras métricas, rachas, ejercicios sin practicar) sigue sin decidirse (ver `docs/roadmap.md`).

Las estadísticas se calculan **exclusivamente con los registros de `training_logs`**. No se rellenan
huecos: un día o una semana sin puntuaciones no aparece en la respuesta y nunca cuenta como 0. El 0 es una
puntuación real y entra en las medias.

### API

`GET /api/pets/:petId/stats` (`server/src/routes/stats.ts`; solo lectura). Exige sesión (401); no aplica
CSRF porque no escribe. Sin `Cache-Control` propio: lo hereda de `/api/pets` (`no-store`). El usuario sale
siempre de la sesión.

| Parámetro    | Descripción                                                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `from`, `to` | Intervalo inclusivo `YYYY-MM-DD`. Sin `to`: hoy (Europe/Madrid). Sin `from`: 30 días antes de `to`.                                       |
| `exerciseId` | Solo las puntuaciones de ese ejercicio. Sin él, todos los ejercicios de la mascota.                                                       |
| `shift`      | Solo ese turno (`casa`, `manana`, `tarde`, `noche`). Sin él se incluyen también los registros sin turno. La interfaz actual no lo ofrece. |

Objeto estricto: un parámetro desconocido (p. ej. `userId`) o repetido es un 400. `from` y `to` solo se
validan por formato (se puede consultar historial de más de 30 días); el intervalo no puede tener más de
**366 días** (ambos extremos incluidos) ni `from` ser posterior a `to` (se valida con los valores por
defecto ya aplicados). Respuestas: 200 `{ stats }`; 400 `VALIDATION_ERROR`; 401; 404 si la mascota no es
del usuario o no existe (también con un `petId` que no es UUID), o si el ejercicio no es accesible (el mismo
404 `Mascota o ejercicio no encontrado` que el listado del historial); 500 genérico.

```json
{
  "stats": {
    "from": "2026-10-26",
    "to": "2026-11-04",
    "series": [
      { "date": "2026-10-28", "averageScore": 0, "scoreCount": 1 },
      { "date": "2026-10-29", "averageScore": 2.5, "scoreCount": 2 }
    ],
    "weeks": [{ "weekStart": "2026-10-26", "activeDays": 2, "scoreCount": 3, "averageScore": 1.67 }]
  }
}
```

### Métricas disponibles

- **`series` (evolución):** un punto por día con al menos una puntuación, en orden cronológico:
  `averageScore` (media de las puntuaciones de ese día, 2 decimales) y `scoreCount` (cuántas la forman).
  Sin `exerciseId` es la media diaria de toda la mascota; con él, la evolución de ese ejercicio.
- **`weeks` (resumen semanal):** una entrada por semana (lunes a domingo; `weekStart` es el lunes) con
  `activeDays` (días distintos con puntuaciones), `scoreCount` y `averageScore`. Solo cuenta lo que cae
  dentro del intervalo, así que la primera y la última semana pueden ser parciales y `weekStart` puede ser
  anterior a `from`. La semana se calcula con `date_trunc('week', trained_on)` sobre la columna `date`, sin
  zonas horarias.

No hay otras métricas: nada de rachas, ejercicios sin practicar ni comparativas.

### Implementación

- Contrato y reglas de intervalo: `shared/src/trainingStats.ts` (`trainingStatsQuerySchema`,
  `resolveTrainingStatsRange`, `trainingStatsRangeIssue`, `trainingStatsResponseSchema`).
- `TrainingLogRepository.getStats(userId, query)` (`trainingLogRepository.ts`): comprueba que la mascota
  es del usuario y que el ejercicio es accesible (si no, `null` → 404) y lanza **dos** consultas
  parametrizadas (por día y por semana) con las mismas condiciones: `user_id`, `pet_id`, intervalo,
  `score IS NOT NULL` (barrera adicional: la columna ya es `NOT NULL` con `CHECK` 0-4) y, si procede,
  ejercicio y turno. Las dos consultas no comparten instantánea.
- Cliente: `services/stats.ts`, `lib/statsFormat.ts` (periodos y formato), `components/stats/ScoreChart.tsx`
  (SVG propio, sin dependencias, más `ScoreTable`), `components/stats/WeeklySummary.tsx` y
  `pages/StatsPage.tsx`.

### Interfaz (`/app/estadisticas`)

Selectores de mascota (la primera por defecto), de ejercicio («Todos los ejercicios» o uno del catálogo) y
de periodo (últimos 30 días, 90 días, 6 meses y último año, hasta el máximo de 366 días; siempre hasta hoy
en Europe/Madrid). La selección vive en el estado de la pantalla, sin persistir. Gráfica de línea con la
puntuación de 0 a 4 en el eje vertical y las fechas en el horizontal: **solo se dibujan los días con
puntuaciones; la línea une únicamente días consecutivos y nunca cruza un hueco**. Alternativa accesible: el
SVG tiene título y descripción, cada punto un `<title>` con su fecha y su media, y una tabla desplegable con
los mismos datos. Debajo, la tabla del resumen semanal. Estados de carga, error (con «Reintentar»), sin
mascotas y sin puntuaciones en el periodo. La entrada «Estadísticas» del menú está activa.

### Pruebas

Unitarias: esquemas (`shared/src/trainingStats.test.ts`), SQL del repositorio con base simulada
(`trainingLogRepository.test.ts`), ruta (`routes/stats.test.ts`) y cliente (`services/stats.test.ts`,
`lib/statsFormat.test.ts`, `components/stats/ScoreChart.test.tsx`, `pages/StatsPage.test.tsx`). De
integración: `server/src/trainingLogs/getStats.int.test.ts` (agregación real por día y semana, filtros por
ejercicio y turno, intervalo inclusivo, aislamiento entre usuarios y entre mascotas, y el endpoint HTTP).
Se ejecutó **solo ese archivo** contra `dogapp_test` (11 tests correctos); no forma parte de una pasada
completa de `npm run test:int`.

## Fotografías de las mascotas

Una fotografía de perfil por mascota. Decisión acordada: se guarda en PostgreSQL, en una tabla independiente
de `pets`, sin almacenamiento externo.

### Modelo de datos (`pet_photos`)

Migración `1793800000000_create-pet-photos` (aditiva), aplicada en `dogapp_dev` (13 de noviembre de 2026) y en `dogapp_test`.

| Columna                    | Tipo        | Notas                                                   |
| -------------------------- | ----------- | ------------------------------------------------------- |
| `pet_id`                   | uuid        | clave primaria: una fotografía por mascota              |
| `user_id`                  | uuid        | propietario, para el aislamiento                        |
| `content_type`             | text        | `image/jpeg`, `image/png` o `image/webp` (`CHECK`)      |
| `byte_size`                | integer     | 1 a 524288 y **igual a `octet_length(data)`** (`CHECK`) |
| `width`, `height`          | integer     | 64 a 1024 y `height = width` (`CHECK`)                  |
| `data`                     | bytea       | la imagen                                               |
| `created_at`, `updated_at` | timestamptz | `updated_at` lo mantiene la aplicación                  |

- **Relación con `pets`:** FK compuesta `(pet_id, user_id)` → `pets (id, user_id)` (la `UNIQUE` que ya añadió
  `create-training-logs`) con `ON DELETE CASCADE`: la base de datos impide una fotografía de un usuario sobre la
  mascota de otro, y al eliminar la mascota (o la cuenta) se elimina su fotografía. Índice por `user_id`.
- **`down`:** se niega a revertir si hay fotografías (bloquea la tabla antes de comprobarlo) y no usa `CASCADE`.
- **Contrato (`shared`):** `Pet.photoUrl: string | null`, de la forma `/api/pets/:id/photo?v=<versión>`. La
  versión es `updated_at` en milisegundos y sale de una subconsulta en las consultas de mascotas
  (`petRepository`); **la imagen nunca viaja en el listado ni en la ficha**. Las reglas (límites, firmas de
  formato, lectura de dimensiones) están en `shared/src/petPhoto.ts` y las usan cliente y servidor.

### API (`/api/pets/:petId/photo`)

Router propio (`routes/petPhoto.ts`), montado antes del de mascotas. Todas las rutas exigen sesión (401); PUT y
DELETE, además, token CSRF (403) y `Origin` exacto (global en `app.ts`, antes de leer el cuerpo). El
propietario sale siempre de la sesión y va en el `WHERE` de cada consulta: una mascota ajena o inexistente
responde igual (404) y no se escribe nada.

- **GET:** imagen binaria con su `Content-Type` real, `Content-Disposition: inline`, `X-Content-Type-Options:
nosniff` y `ETag` (la versión). Si la URL lleva `?v=` igual a la versión vigente,
  `Cache-Control: private, max-age=31536000, immutable`; si no, `private, no-cache` (se revalida con
  `If-None-Match` → 304). Nunca caché pública: sustituye al `no-store` general de `/api/pets` solo en esta ruta.
- **PUT:** cuerpo **binario** (`express.raw`, límite 512 KB; no el parser JSON, que solo admite 100 KB). El
  `Content-Type` declarado debe ser uno de los tres (415 si no; además actúa como defensa CSRF, porque un tipo
  no «simple» exige una comprobación previa que la API no autoriza). El contenido se valida de verdad con
  `inspectPetPhoto`: tamaño (413 si supera 512 KB), firma del formato, dimensiones legibles de 64 a 1024 px y
  cuadrada (400 `INVALID_IMAGE`). Se guarda el tipo **detectado**, no el declarado. Crea o reemplaza con un
  `INSERT … ON CONFLICT (pet_id) DO UPDATE` condicionado a que la mascota sea del usuario y responde
  `{ photoUrl }` con la versión nueva.
- **DELETE:** 204; 404 si no había fotografía.

### Eliminación de metadatos (EXIF)

El cliente genera el JPEG desde un Canvas, así que no lleva EXIF. Pero la API también puede recibir una imagen
directamente, por lo que `pets/stripImageMetadata.ts` la limpia **sin decodificarla ni recomprimirla** (solo
recorre el contenedor): JPEG (quita APP1 EXIF/XMP, APP3–APP15 como IPTC, y comentarios; conserva JFIF e ICC),
PNG (`eXIf`, `tEXt`, `zTXt`, `iTXt`, `tIME`) y WebP (bloques EXIF y XMP, sus indicadores en VP8X y el tamaño
RIFF). Si el contenedor no se puede recorrer con seguridad, se rechaza (400). Consecuencia: una foto con
orientación EXIF subida directamente a la API se vería sin girar; el cliente ya entrega la imagen orientada.

### Procesamiento en el cliente

- `lib/photoProcess.ts`: valida el archivo elegido por su contenido (no por la extensión ni el tipo declarado;
  máximo 25 MB de original), lo decodifica con el navegador (que aplica la orientación EXIF) y genera con Canvas
  el JPEG cuadrado de 512 px, rellenando de blanco el fondo (transparencias). Baja la calidad JPEG por pasos
  y, si hace falta, el lado, hasta quedar bajo 512 KB, y repite la validación del servidor antes de enviarlo.
- `lib/photoCrop.ts`: matemática pura del encuadre (en coordenadas de la imagen original; siempre 1:1): arrastre,
  zoom alrededor de un punto y pellizco calculado desde el estado inicial del gesto (sin acumular error).
- `components/PhotoCropper.tsx`: modal a pantalla completa en móvil (áreas seguras) y centrado desde `sm`;
  gestos con eventos de puntero (`touch-action: none`), control de zoom, botones y teclado como alternativa,
  vista previa en directo, página inerte mientras está abierto. `components/PetPhotoField.tsx`: avatar actual,
  «Añadir/Cambiar fotografía», «Hacer foto» (solo en pantallas táctiles, `capture`) y «Eliminar fotografía».
- `services/petPhoto.ts` (subida binaria con `AbortSignal`), `pets/usePetPhoto.ts` y `PetAvatar` (marcador de
  carga y vuelta al avatar predeterminado si la imagen falla). Los `object URL` se revocan siempre y no se
  pueden enviar dos subidas a la vez.

### Flujos

- **Subir o sustituir** (ficha y edición): elegir → recorte → «Guardar fotografía» → `PUT`. La foto se guarda al
  confirmar el encuadre, sin esperar a «Guardar cambios». Tras guardar, `usePetPhoto` actualiza la pantalla y
  pide de nuevo la lista del estado compartido (`ActivePet`); como la URL lleva la versión, el navegador no
  reutiliza la imagen anterior. Cabecera, Inicio, Estadísticas y listado leen esa única lista (el listado ya no
  hace una petición propia).
- **Alta:** la fotografía recortada queda preparada con una vista previa local y se sube justo después de crear
  la mascota; si la subida falla, la mascota se crea igualmente y la ficha lo avisa.
- **Eliminar:** confirmación en línea → `DELETE` → vuelve el avatar predeterminado en todas las vistas.

### Pruebas y estado de la verificación

- **Unitarias:** validación de formatos, tamaño y dimensiones (`pets/petPhotoInspection.test.ts`), eliminación de
  metadatos, rutas y permisos (`routes/petPhoto.test.ts`), SQL de los repositorios con base simulada,
  comprobaciones estáticas de la migración, recorte y pellizco, procesamiento con Canvas simulado, servicio,
  `PetAvatar`, `PhotoCropper`, y los flujos de pantalla y el estado compartido (`pages/PetPhotos.test.tsx`).
- **Integración:** `routes/petPhoto.int.test.ts` (18 tests contra `dogapp_test`): subida, consulta, sustitución,
  eliminación, versión de la URL, ETag y 304, aislamiento y CSRF, validación, EXIF eliminado, restricciones
  de la tabla en SQL y `ON DELETE CASCADE`.
- **Qué NO se ha hecho:** las capturas visuales (1280, 820, 390 y 320 px) usaron datos simulados y una API falsa,
  sin base de datos; los gestos táctiles se simularon con eventos táctiles de Chrome sin cabeza; **no se ha
  probado con un teléfono físico** ni con la cámara real; **no hay validación visual contra `dogapp_dev`**. La migración se ejecutó y validó en `dogapp_test` y se aplicó en `dogapp_dev` el 13 de noviembre de 2026, pero sigue sin validarse visualmente con una fotografía real en `dogapp_dev`.
- **Migraciones en tests:** `testing/migrationOrder.ts` hace que los tests que revierten una migración concreta
  reviertan antes las posteriores y restauren siempre todas (`node-pg-migrate` comprueba el orden también al
  revertir). Lo prueban `migrationOrder.test.ts` y `migrationOrder.int.test.ts`.

## Marca e interfaz móvil

- **Marca:** `components/BrandLogo.tsx` es el único punto de integración. `BrandMark` pinta `assets/brand/logo-256.png`
  (trazo negro transparente) y, con `onDark`, `logo-light-256.png` (mismo dibujo en `brand-100`, sin pieza de fondo)
  a 44 px; la imagen es decorativa (`alt=""`) porque el nombre lo da el texto o el `aria-label` del enlace.
- **Zonas táctiles:** `buttonSizeClasses` añade `max-sm:min-h-11`; los campos (`TextField`, `SelectField`,
  `TextAreaField`) llevan `min-h-11`; `backLinkClass` y `rowActionClass` (en `ui.tsx`) dan 44 px a los enlaces
  «← Volver» y a las acciones de fila. En `sm` o más, los botones vuelven a su tamaño compacto.
- **Rejillas:** una rejilla que en móvil tiene una sola columna lleva `grid-cols-1` (pista `minmax(0, 1fr)`); sin
  él, el ancho mínimo del contenido (un nombre largo con `truncate`, por ejemplo) ensancha la pista y desborda.
- **Historial:** `TrainingHistory` usa una rejilla con la puntuación en su propio elemento (una columna en móvil,
  dos desde `sm`), de modo que su posición no depende de la longitud de ningún texto.
- **Puntos de cambio y barra lateral:** desde `md` (768 px) la barra lateral ocupa 256 px, así que un punto de
  cambio `sm:` mide el ancho de la pantalla, no el del contenido. Las cabeceras de «Mascota activa» (`DashboardPage`)
  y de la ficha (`PetDetailPage`) cambian a fila con `lg:` por ese motivo.
- **Aviso de cambios sin guardar:** ver «Coherencia con el estado de la pantalla», más arriba.

## Despliegue en Vercel (fase A, bloque 1)

Adaptación de la aplicación para Vercel Hobby + Neon, **sin duplicar la lógica**: Express y todos los servicios son los mismos.
Estado: **implementado y probado solo con pruebas unitarias; no desplegado ni probado en Vercel** (ver «Pendiente de probar en staging»).

- **Composición compartida** (`server/src/compose.ts`, `composeApp`): de la configuración validada y un pool, construye
  servicios, repositorios, correo y almacén de límites en PostgreSQL, y llama a `createApp`. La usan:
  - `server/src/server.ts` (local y Render): `listen`, temporizador de limpieza (`startSessionPurge`) y apagado ordenado.
    Su comportamiento no cambia; solo delega la composición.
  - `server/src/vercel.ts` (Vercel): no abre puerto, no lee `.env`, no arranca temporizadores y no sirve la web.
- **Punto de entrada**: `api/index.mjs` reexporta el `handler` de `server/dist/vercel.js` (código compilado por el mismo
  `tsc` que usa Render). El build (`npm run build`) debe generar `server/dist/vercel.js` antes de empaquetar la función.
- **Inicialización perezosa y memoizada** (`createLazyHandler`): la aplicación se construye en la primera petición; las
  simultáneas comparten esa misma construcción. Si falla (p. ej. falta una variable), la petición recibe un 500 genérico
  (el detalle, que nombra variables pero nunca valores, solo va al log) y el fallo **no se memoiza**: la siguiente petición
  lo reintenta. Si la composición falla, se cierra el pool.
- **Estado entre invocaciones**: solo se comparte lo creado una vez al arrancar la instancia (la aplicación de Express, que
  no guarda estado por petición —`res.locals` es por petición—, el pool y el limitador de la limpieza, por instancia a
  propósito). No se guarda nada de ninguna petición en el módulo.
- **Segundo plano**: `createWaitUntilBackgroundTasks` (`waitUntil` de `@vercel/functions`) para el reenvío de verificación y
  la limpieza. **Limpieza**: `createOpportunisticPurge` se dispara tras un inicio de sesión correcto
  (`onLoginSucceeded`) y ejecuta `createPurgeExpiredState` (sesiones y contadores de límites caducados), como mucho una vez
  por hora y por instancia. Sin `setInterval`.
- **Pool**: `DATABASE_POOL_MAX` (opcional, entero de 1 a 20). Por defecto, 10 en el servidor de larga duración y **5 en
  Vercel** (cada instancia tiene su propio pool). `keepAlive` activado. En ejecución se usa el endpoint `-pooler` de Neon.
- **Migraciones**: `migrate:prod` rechaza una `DATABASE_URL` con host `-pooler` (el bloqueo de sesión de las migraciones no
  funciona a través del pooler): hay que usar el host directo. El mensaje no incluye el host.
  Además de producción, `migrate:prod` migra una base de **staging**: la lista permitida de nombres
  (`config/productionDatabase.ts`) admite los terminados en `_prod` y en `_staging` (minúsculas, dígitos y `_`; sin
  segmentos `dev`/`test`), y nada más. Se mantienen todas las demás guardas, también para staging: host remoto (no
  localhost), sin `-pooler`, sin parámetros que cambien el destino, distinta de `TEST_DATABASE_URL`, base real
  conectada igual a la de la URL y sin la marca de base de pruebas desechable, `--confirm <nombre>` exacto
  (`--confirm dogapp_staging` solo vale para una URL de `dogapp_staging`) y solo «up». Ejemplo (en tu terminal, con
  `DATABASE_URL` solo en esa sesión): `npm run migrate:prod -- --confirm dogapp_staging`.
- **`vercel.json`**: región `fra1`; build `npm run build` y salida `client/dist`; función `api/index.mjs`
  (`maxDuration` 30 s, `includeFiles: server/dist/**`); rewrites `/api/(.*)` → función y fallback SPA → `/index.html`
  (excluye `/api/`, `/assets/` y cualquier ruta con un punto, para que un chunk antiguo dé 404 y no HTML); y, para lo que
  sirve el CDN, la **misma** CSP y cabeceras de seguridad que helmet (las respuestas de la API las sigue poniendo la
  función) y la política de caché de `clientApp.ts` (`/assets` inmutable; `index.html`, `sw.js`, `manifest.webmanifest` y las
  rutas de la SPA con `no-cache`; iconos 1 día). `vercelConfig.test.ts` falla si `vercel.json` diverge de helmet,
  de `cacheControlFor` o del fallback SPA de Express.
- **Diferencias conocidas con Express**: (1) las rutas con un punto en un segmento intermedio (p. ej. `/a.b/c`) las
  resuelve Express con el fallback SPA y `vercel.json` no (ninguna ruta de la aplicación las tiene); (2) Express enruta
  `/API/...` sin distinguir mayúsculas y Vercel sí (esa ruta cae en la SPA: inocuo).
- **Variables de entorno en Vercel** (nombres, sin valores): `DATABASE_URL` (pooler), `APP_ORIGIN` (exacto, https),
  `LOG_HASH_KEY`, `RESEND_API_KEY`, `EMAIL_FROM`, `TRUST_PROXY`, `REGISTRATION_OPEN` (`false`), `DATABASE_POOL_MAX`
  (opcional) y `EMAIL_LOGO_URL` (opcional). No se definen `PORT`, `DEV_MAILBOX` ni `TEST_DATABASE_URL`.
- **Pendiente de probar en staging**: que el cuerpo de las peticiones (JSON y la foto binaria de hasta 512 KB) llega
  intacto a Express; que el binario nativo de Argon2 y `server/dist` se empaquetan; el valor correcto de `TRUST_PROXY`
  (previsto `1`, comprobándolo con la IP del log de seguridad); que Vercel interpreta cada `source` de `vercel.json` como
  las pruebas (que son una aproximación de su sintaxis); que `/api/...` conserva la URL original tras el rewrite; el
  arranque en frío con Neon dormido; y el uso real de `waitUntil`.

## Pendiente para fases posteriores

CI, autenticación y sesiones (con sus pruebas), modelo de datos definitivo. Ver `docs/roadmap.md`.
