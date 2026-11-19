# Dog Training App

Aplicación web multiusuario para el seguimiento del adiestramiento canino. Estado actual: implementadas las Fases 0 a 4 del roadmap y parte de la Fase 5 (cimientos, autenticación con verificación de correo, mascotas, catálogo de ejercicios y registro de sesiones de entrenamiento). Está implementada la **planificación diaria por turnos**: un plan común de hasta 30 ejercicios por mascota, cuatro turnos (Casa, Mañana, Tarde y Noche) con estado y puntuaciones independientes, el **editor del plan** (`/app/mascotas/:petId/plan`) y la pantalla **«Entrenar»** (`/app/entrenar`), donde se puntúa cada ejercicio por turno y fecha (hoy y los 30 días anteriores). Hay un acceso «Entrenar» en el menú y en la ficha de cada mascota. Las pantallas del plan y de «Entrenar» están probadas con tests unitarios y, el 4 de noviembre de 2026, se verificaron **manualmente en un navegador real** contra `dogapp_dev` (E8 completada funcionalmente; ver «Verificación manual (E8)»); sus migraciones (`add-training-shifts` y `unify-plan-across-shifts`) ya están aplicadas en `dogapp_dev` y en `dogapp_test` (ver «Migraciones» y `docs/roadmap.md`). La **Fase 5 (panel de progreso) está en curso**: ya existen la página **«Estadísticas»** (`/app/estadisticas`, con la evolución de las puntuaciones de 0 a 4 y un resumen semanal por mascota y ejercicio, calculados solo con registros reales; API `GET /api/pets/:petId/stats`) y un **Inicio** con la actividad, el progreso y los últimos entrenamientos de la mascota elegida. Ambas pantallas están probadas con tests unitarios (la agregación SQL, además, con un test de integración contra `dogapp_test`) y **no se han verificado a mano en un navegador**. Las mascotas pueden tener una **fotografía de perfil** (ver «Fotografías de las mascotas»). El **logotipo definitivo** está integrado y la interfaz móvil se auditó y se corrigió el 13 de noviembre de 2026 (ver «Marca e interfaz móvil»). Quedan por decidir otras métricas del panel (ver `docs/roadmap.md`) y la preparación para producción (Fase 6).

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
falsificar su IP y eludir los límites de peticiones. `DATABASE_POOL_MAX` (opcional, entero de 1 a 20) fija las conexiones máximas del pool de PostgreSQL (10 por defecto; 5 en Vercel). `REGISTRATION_OPEN` (opcional, `false` por defecto) abre o cierra el registro de cuentas nuevas: con la
variable ausente o en `false`, `POST /api/auth/register` responde 403 `REGISTRATION_CLOSED`; solo el
valor exacto `true` lo abre (cualquier otro valor impide arrancar). Para abrirlo, cambia la variable a
`true` y reinicia el servidor (en un alojamiento como Vercel: actualiza la variable de entorno y vuelve a
desplegar); para cerrarlo, ponla en `false` (o bórrala) y reinicia. No hay ninguna ruta de la API que lo
cambie. Iniciar sesión y verificar el correo no dependen de esta variable. `RESEND_API_KEY` y `EMAIL_FROM` configuran el envío del correo de verificación con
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

| Script                                          | Acción                                            |
| ----------------------------------------------- | ------------------------------------------------- |
| `npm run build`                                 | Compila shared, server y client                   |
| `npm run typecheck`                             | TypeScript en todos los workspaces                |
| `npm test`                                      | Pruebas unitarias (servidor y cliente, Vitest)    |
| `npm run test:int`                              | Pruebas de integración, solo contra `dogapp_test` |
| `npm run migrate:up:test` / `migrate:down:test` | Migraciones solo en `dogapp_test`                 |
| `npm run lint`                                  | ESLint                                            |
| `npm run format` / `format:check`               | Prettier                                          |
| `npm run migrate:up` / `migrate:down`           | Aplica / revierte una migración (node-pg-migrate) |
| `npm run migrate:create -- nombre`              | Crea una migración SQL nueva                      |

## Pruebas

```powershell
npm test                       # una pasada (desde la raíz): solo pruebas unitarias
npm run test:watch -w server   # modo watch: solo pruebas unitarias
```

Vitest tiene dos proyectos, `unit` (sin base de datos) e `integration` (escribe en PostgreSQL). Comandos
seguros, siempre con `--project` (desde `server/` si usas `npx`):

```powershell
# Unitarias (no tocan ninguna base de datos)
npm test
npx vitest run --project unit
npx vitest run --project unit ruta/del/archivo.test.ts

# Integración: SOLO contra la base de pruebas preparada (ver «Pruebas de integración»)
npm run test:int
npx vitest run --project integration src/routes/dayScore.int.test.ts
```

> **No ejecutes `vitest run` (ni `npx vitest`) sin `--project`.** Sin proyecto, o con un patrón
> (`--project "int*"`), Vitest solo ejecuta las pruebas unitarias; el proyecto `integration` únicamente se
> registra si se pide por su nombre exacto (`--project integration`, que ya usa `npm run test:int`). Pasar un
> archivo `*.int.test.ts` por ruta sin ese proyecto no ejecuta nada. Aun así, ejecuta siempre las pruebas
> con `--project` para que quede claro qué se lanza.

> **Ejecuta Vitest siempre desde `server/`** (o con los scripts de npm, que ya lo hacen). Esa carpeta
> contiene `server/vitest.config.ts`, y es esa configuración la que aplica la selección explícita de
> proyectos y la exclusión de las pruebas de integración sin autorización. Ejecutar Vitest desde la raíz del
> repositorio o desde otro directorio puede usar otra configuración (o ninguna) y **no es equivalente**: las
> afirmaciones de esta sección solo valen para los comandos documentados, lanzados desde `server/`. Las
> guardas de PostgreSQL (nombre `*_test`, marca de la base y comprobación contra `DATABASE_URL`) son una
> segunda protección, pero no sustituyen la ejecución correcta de los comandos documentados.

Vitest + Supertest en `server/` (el mismo comando ejecuta también los tests del cliente). Las pruebas no
necesitan `.env` ni PostgreSQL: usan `createApp({ checkDatabase })` con una comprobación simulada y no
abren puertos.

Validación unitaria actual (13 de noviembre de 2026): **2841 tests en 131 archivos, correctos** en 20 de 20
ejecuciones consecutivas de la suite completa (10 de ellas con la CPU saturada a propósito), además de
`typecheck`, `lint`, `format:check` y `build` sin errores. No se repitieron los tests de integración: los cambios
de esa jornada solo tocan el cliente.

Validación anterior (4 de noviembre de 2026; la de integración sigue siendo la última): **2328 tests unitarios correctos** (`npm test`, 98
archivos) y `npm run build` correcto. De integración, los **19 archivos** se ejecutaron **individualmente**
con `--project integration` contra PostgreSQL real (`dogapp_test`, recreada y marcada), con **440 tests
superados y 0 fallidos**: los otros 17 archivos suman 337 y los dos archivos de
`deleteScore` (`planRepository.int.test.ts` y `dayScore.int.test.ts`), 103. **No se ha ejecutado una pasada
completa de `npm run test:int`**, así que los 440 no son el resultado de una única ejecución. Los 408 tests
de una validación anterior (3 de noviembre de 2026) ya no son una referencia actual. Son cifras puntuales de
esas ejecuciones, no una garantía actual: cambian con el código.

### Verificación manual (E8)

El 4 de noviembre de 2026 se verificaron a mano, en un navegador real (Chrome, en vista de escritorio y con
emulación de vista móvil mediante las herramientas de desarrollo de Chrome, sin teléfono físico) y contra
`dogapp_dev`, el inicio de sesión, el menú, «Mis mascotas», el editor del plan (carga, ejercicios, turnos,
aviso de cambios sin guardar y guardado), «Entrenar» (selector de mascota, pestañas de turno, navegación
por fechas, guardar, modificar y quitar puntuaciones, turnos desactivados y ejercicios retirados) y el
Historial. Es una comprobación manual, **no** una prueba automatizada: sus resultados proceden de la
persona que la realizó y no están registrados en ningún test.

No consta verificación con lectores de pantalla (NVDA, Narrador) ni con zoom, y de las salidas protegidas
de «Entrenar» no hay un resultado detallado caso por caso. Incidencia cosmética conocida: la fecha de la
barra superior se trunca en vista móvil (ver `docs/roadmap.md`).

### Pruebas de integración (con PostgreSQL)

> **Estado (4 de noviembre de 2026):** `dogapp_test` se recreó vacía, con las 8 migraciones que entonces existían aplicadas, y está
> marcada como desechable. Ya no contiene la copia de los datos de desarrollo que se usó para ensayar la
> migración de `dogapp_dev`. `npm run test:int` es seguro de ejecutar **solo** mientras `TEST_DATABASE_URL`
> apunte a esa base marcada, porque **vacía todas sus tablas**. Los 19 archivos de integración se han
> ejecutado individualmente contra ella (440 tests superados, 0 fallidos); no consta una pasada completa de
> `npm run test:int`. Tras esas ejecuciones la base quedó con las 8 migraciones entonces existentes aplicadas y en orden, la marca
> intacta, las tablas de aplicación vacías y sin restricciones temporales, tablas auxiliares ni conexiones
> abiertas. `dogapp_dev` no se modificó. No marques como desechable ninguna base con datos que quieras conservar. La copia de seguridad de
> `dogapp_dev` está fuera del repositorio. Hoy, con `create-rate-limits`, `dogapp_test` tiene las 10 migraciones.

Usan una base **independiente y desechable** cuyo nombre debe terminar en `_test` y que debe llevar una
**marca** en su propio comentario. Si necesitas crearla de nuevo, hazlo una vez con un superusuario de
PostgreSQL (el rol de la aplicación no tiene `CREATEDB`) y márcala. Solo hay que marcar una base creada para
ser desechable: **nunca** una que contenga datos que quieras conservar ni una copia de `dogapp_dev`.

```sql
CREATE DATABASE dogapp_test OWNER dogapp;
COMMENT ON DATABASE dogapp_test IS 'dogapp-disposable-test-db';
```

Después crea `.env.test` en la raíz (ignorado por Git) con
`TEST_DATABASE_URL=postgresql://USUARIO:CONTRASEÑA@localhost:5432/dogapp_test`, aplica el esquema con
`npm run migrate:up:test` y ejecuta `npm run test:int`. Con la `dogapp_test` actual, que ya está migrada y
marcada, basta con `npm run test:int`.

Los tests unitarios se ejecutan con `npm test` y nunca usan base de datos. Vitest solo registra el proyecto
de integración cuando se pide explícitamente `--project integration` (lo hace `npm run test:int`).

Las guardas, que se comprueban **contra la propia base de datos conectada** antes de migrar, revertir o
vaciar nada, exigen: que la URL acabe en `_test` y no coincida con `DATABASE_URL`, que `current_database()`
acabe en `_test` y que el comentario de la base sea exactamente `dogapp-disposable-test-db`. Una base
`*_test` sin esa marca (por ejemplo, una que contenga una copia de datos reales) se rechaza con un error que
explica cómo marcarla. `npm run migrate:up:test` y `migrate:down:test` pasan por las mismas guardas.
Los comandos `migrate:up` y `migrate:down` (sin `:test`) apuntan a `dogapp_dev` y no las usan.

Ten en cuenta que `npm run test:int` aplica antes las migraciones pendientes en `dogapp_test`
(`globalSetup`) y, entre pruebas, **vacía todas sus tablas** salvo `pgmigrations` (también el catálogo
de ejercicios sembrado por la migración). Algunas pruebas revierten y vuelven a aplicar migraciones, de
modo que los identificadores y fechas de `pgmigrations` cambian entre ejecuciones. Nunca se ejecuta
contra `dogapp_dev`.

## Fotografías de las mascotas

Cada mascota puede tener una fotografía de perfil (una por mascota). Se muestra en el Inicio, el selector de
mascota de la cabecera, el listado, la ficha y los formularios de alta y edición (componente `PetAvatar`);
sin fotografía, o si la imagen no carga, se ve el avatar predeterminado (huella o inicial).

- **Formatos y tamaño:** JPEG, PNG y WebP; como máximo **512 KB** y cuadrada (entre 64 y 1024 px de lado).
- **En el navegador (móvil primero):** «Añadir/Cambiar fotografía» abre el selector del sistema (cámara,
  galería o archivos) y, en pantallas táctiles, «Hacer foto» abre directamente la cámara. La imagen se abre
  en un recorte cuadrado: se arrastra con un dedo, se amplía con dos dedos o con el control de zoom (también
  rueda del ratón y teclado), con vista previa en directo. Al confirmar, el navegador genera con Canvas un
  JPEG de 512 × 512 px (calidad ajustada para quedar bajo 512 KB), con la orientación EXIF ya aplicada y sin
  metadatos. No hay dependencias nuevas.
- **Almacenamiento:** en PostgreSQL, en la tabla independiente `pet_photos` (no hay almacenamiento externo).
  Las respuestas de mascotas solo llevan `photoUrl`; la imagen se pide aparte.
- **API** (todas exigen sesión; PUT y DELETE, además, token CSRF y `Origin`):
  - `GET /api/pets/:petId/photo`: devuelve la imagen. 404 si no hay fotografía o la mascota no es de la persona.
  - `PUT /api/pets/:petId/photo`: crea o reemplaza. Cuerpo **binario** con `Content-Type` `image/jpeg`,
    `image/png` o `image/webp` (no JSON ni base64). Responde `{ "photoUrl": "…?v=<versión>" }`. 400
    `INVALID_IMAGE` (formato, dimensiones, no cuadrada), 413 (más de 512 KB), 415 (tipo declarado no admitido).
  - `DELETE /api/pets/:petId/photo`: elimina (204); 404 si no había.
    El servidor no se fía del tipo declarado: comprueba la firma del formato y las dimensiones reales, y guarda
    la imagen **sin metadatos** (EXIF/GPS, XMP, comentarios). Detalle en `docs/architecture.md`.

### Estado de la verificación de las fotografías

- Probadas con tests unitarios (2841 en total en el proyecto el 13 de noviembre de 2026) y con **18 tests de integración contra
  `dogapp_test`** (subir, consultar, sustituir, eliminar, aislamiento, validación, restricciones de la tabla,
  `ON DELETE CASCADE`, ETag y caché); la suite de integración completa (473 tests) pasa en `dogapp_test`.
- La migración `create-pet-photos` se validó en `dogapp_test` y **se aplicó en `dogapp_dev` el 13 de noviembre de 2026** (comprobaciones previas, copia de seguridad fuera del repositorio verificada con `pg_restore --list` y la API parada). Tras migrar, `dogapp_dev` tiene 9 migraciones, `pet_photos` existe y está vacía, y los datos existentes siguen intactos.
- Las capturas visuales del recorte y de las pantallas se hicieron con **datos simulados** (navegador de
  escritorio sin cabeza y una API falsa), sin base de datos. Los gestos táctiles se simularon con eventos
  táctiles: **no se ha probado con un teléfono físico** (ni con su cámara real ni con fotos reales de móvil),
  y **no se ha hecho una validación visual contra `dogapp_dev`**.

## Marca e interfaz móvil

**Logotipo.** El logotipo definitivo es solo símbolo (sin texto) y se integra por un único punto,
`client/src/components/BrandLogo.tsx` (`BrandMark` y `BrandLogo`). Recursos:

- `client/src/assets/brand/logo-256.png`: PNG transparente con el trazo negro del original, para fondos claros
  (cabecera pública y móvil, pantallas de acceso).
- `client/src/assets/brand/logo-light-256.png`: el mismo dibujo y el mismo canal alfa con el trazo en `brand-100`
  (`#d9eee3`), para el verde oscuro de la barra lateral. Solo cambia el color del trazo.
- `client/public/`: `favicon.ico`, `favicon-32.png`, `favicon-48.png` y `apple-touch-icon.png` (sobre fondo blanco).
- `docs/brand/`: los originales de partida (ver `docs/brand/README.md`).

Limitaciones conocidas: a 16 px el favicon es poco legible (el dibujo es de trazo fino); una variante simplificada
requeriría un diseño nuevo. Para que el correo de verificación muestre el logotipo hay que publicarlo en una URL
pública https y ponerla en `EMAIL_LOGO_URL`.

**Interfaz móvil.** El 13 de noviembre de 2026 se auditó la interfaz a 320, 375, 390, 430 y 768 px. Criterios que
quedan aplicados y que conviene mantener:

- Zonas táctiles de al menos 44 px en móvil (< `sm`): botones (`buttonSizeClasses`), campos de formulario, selector
  de mascota, enlaces «← Volver» (`backLinkClass`) y acciones de fila (`rowActionClass`), todo en `components/ui.tsx`.
- Toda rejilla de una sola columna en móvil lleva `grid-cols-1` explícito: sin él, la pista toma el ancho mínimo
  del contenido y un texto largo desborda la pantalla.
- La tarjeta del historial (`TrainingHistory`) tiene la puntuación en su propio elemento, alineada a la derecha.
- Los nombres largos se parten en dos líneas (`line-clamp-2`) en lugar de cortarse con «…».
- Las cabeceras de «Mascota activa» (panel) y de la ficha de mascota pasan a disposición en fila desde `lg`, no desde
  `sm`: con la barra lateral visible (desde 768 px) el contenido es mucho más estrecho que la pantalla, y en fila el
  nombre se partía letra a letra y los botones tapaban el texto.

Cómo se verificó: Chrome real sin cabeza, con una API simulada y sin base de datos, y mediciones automáticas de
desbordes y zonas táctiles; **no** con un teléfono físico ni con lectores de pantalla. Sin resolver: las
etiquetas de la barra inferior miden 11 px (a 12 px «Estadísticas» no cabe a 320 px) y los enlaces dentro de
texto corrido siguen por debajo de 44 px.

**Protección de cambios sin guardar.** `useUnsavedChangesGuard` publica el estado de «hay cambios» en la fase de
commit (`useLayoutEffect`) y el bloqueo del router y el aviso de recarga lo leen al decidir. Antes lo hacían en un
efecto posterior y, justo tras guardar, un clic en «Cerrar sesión» o en un enlace no hacía nada. Tiene pruebas
específicas: `lib/useUnsavedChangesGuard.test.tsx` y el bloque «protección de la salida justo tras guardar» de
`pages/PlanEditorPage.test.tsx`. Ver `docs/architecture.md`.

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
- `1793600000000_add-training-shifts`: **aplicada en `dogapp_dev` y en `dogapp_test`** (en `dogapp_dev` el
  4 de noviembre de 2026).
  Base de la planificación diaria por turnos (`casa`, `manana`, `tarde`, `noche`):
  - Crea `pet_training_shifts` (un turno por mascota con su estado activo o no; las mascotas existentes
    reciben los cuatro turnos activos, y las nuevas los reciben al darse de alta) y `pet_plan_items` (la
    lista ordenada de ejercicios de la mascota; esta migración la crea con una lista por turno, que la
    siguiente unifica).
  - Amplía `training_logs`: nueva columna `exercise_id` (rellenada y obligatoria; la FK de `level_id`
    pasa a ser compuesta `(level_id, exercise_id)`) y columna `shift`, **nulable**: los registros
    existentes conservan sus datos con `shift = NULL` («sin turno»). Un índice único parcial permite una
    sola puntuación por mascota, ejercicio, fecha y turno cuando hay turno.
  - Su `down` se niega a revertir si hay elementos de plan, turnos desactivados o registros con turno.
- `1793700000000_unify-plan-across-shifts`: **aplicada en `dogapp_dev` y en `dogapp_test`** (en
  `dogapp_dev` el 4 de noviembre de 2026).
  Convierte el plan en **uno solo por mascota, común a los cuatro turnos**:
  - `pet_plan_items` pierde la columna `shift`; un ejercicio aparece una sola vez por mascota y el máximo
    de 30 ejercicios (posiciones 0 a 29, únicas por mascota) lo refuerza la base de datos.
  - Las listas por turno que existieran se colapsan en una lista común (el orden sale de la posición
    mínima de cada ejercicio). Si una mascota tuviera más de 30 ejercicios **distintos** entre sus turnos,
    la migración **falla sin cambiar nada**.
  - **Pierde información de configuración** que no se recupera al revertir: en qué turnos concretos estaba
    cada ejercicio y el orden propio de cada turno. No toca `training_logs` (puntuaciones e historial) ni
    el estado de los turnos.
  - Su `down` no destruye datos, pero es **aproximado**: copia la lista común, con su orden, a los cuatro
    turnos.
- `1793800000000_create-pet-photos`: **aplicada en `dogapp_dev` (13 de noviembre de 2026) y en `dogapp_test`**. Crea la
  tabla `pet_photos` (migración **aditiva**: no toca `pets` ni ningún dato): una fila por mascota
  (`pet_id` es la clave primaria), FK compuesta `(pet_id, user_id)` hacia `pets (id, user_id)` con
  `ON DELETE CASCADE`, `CHECK` de tipo (JPEG, PNG, WebP), tamaño (≤ 512 KB y igual a la longitud real de
  los datos) y dimensiones (64–1024 px, cuadrada) e índice por usuario. Su `down` se niega a revertir si
  hay fotografías.
- `1793900000000_create-rate-limits`: **aplicada en `dogapp_test` y en `dogapp_dev` (19 de noviembre de 2026; con copia de seguridad previa verificada fuera del repositorio) — no en producción**. Crea la
  tabla `rate_limits` de los contadores de límites de peticiones (migración **aditiva**: `key_hash` HMAC de
  32 bytes como clave primaria, `hits >= 0`, `reset_at` e índice por `reset_at`; sin IP ni correo en claro). Su
  `down` solo borra esta tabla de datos efímeros. **Debe aplicarse en cada base antes de arrancar esta versión**:
  sin ella, las rutas de registro, login y verificación fallan cerradas (500).
- **Estado de las bases de datos:** `dogapp_test` y `dogapp_dev` tienen aplicadas las 10 migraciones (la 10.ª, `create-rate-limits`, se aplicó en `dogapp_dev` el 19 de noviembre de 2026 con copia de seguridad previa; sus datos existentes quedaron intactos). El 4 de noviembre de 2026 se migró `dogapp_dev` con una copia de seguridad previa y un ensayo en
  `dogapp_test`: los registros existentes quedaron con `shift = NULL` y cada mascota con sus cuatro turnos
  activos y un plan vacío. Cuando una base de desarrollo tiene planes o puntuaciones por turno, el `down`
  de `add-training-shifts` se niega a revertir (protege los datos): la vía de retorno es una copia de
  seguridad.

  Procedimiento para una base nueva o pendiente (solo con autorización expresa y confirmando la base de
  destino): copia de seguridad con `pg_dump` fuera del repositorio y comprobación de la copia; primero en
  `dogapp_test` con `npm run migrate:up:test` y después `npm run test:int` (la base de pruebas es
  desechable y no debe contener copias de datos reales; para ensayar con datos reales, usa una base aparte
  creada y marcada a propósito); revisar; y solo entonces `npm run migrate:up` con la API parada. Para volver atrás en
  pruebas: `npm run migrate:down:test` (revierte solo la última). `node-pg-migrate` comprueba el orden de
  las migraciones también al revertir: no se puede aplicar ni revertir una migración mientras falte una
  anterior en el registro. Los tests de migración que revierten y reaplican una concreta usan
  `server/src/testing/migrationOrder.ts` (revierte antes las posteriores y restaura todas, también si el
  test falla), así que no dependen de ser la última migración.

## Seguridad

- `.env` y `.env.*` están en `.gitignore`; solo se versiona `.env.example`.
- Las variables se validan con Zod al arrancar; los errores muestran nombres, nunca valores.
- Las respuestas HTTP no incluyen detalles internos ni trazas.
- **Limitación conocida: no desplegar públicamente la API.** Hay límites de peticiones (registro y
  login), pero el almacén es en memoria y por proceso (con varias instancias haría falta uno
  compartido), cada registro o login cuesta ~80 ms de CPU y 64 MiB de memoria (Argon2id) y faltan las
  protecciones de producción de la Fase 6. Ver `docs/roadmap.md`.
