# Roadmap

Plan de fases de `dog-training-tracker`: herramienta multiusuario de seguimiento del adiestramiento
canino (mascotas, ejercicios y registros diarios de progreso).

**Reglas de este documento**

- Lo marcado como **[PROPUESTA]** es una decisión técnica sugerida que se debe revisar antes de implementar.
- Lo marcado como **[PENDIENTE]** no está decidido: **no se implementa** hasta que se acuerde y se documente aquí.
- No se empieza una fase sin autorización expresa ni se adelanta trabajo de fases futuras.

## Resumen

| Fase | Nombre                            | Estado                                             |
| ---- | --------------------------------- | -------------------------------------------------- |
| 0    | Cimientos                         | Completada y validada (falta prueba de BD caída)   |
| 1    | Autenticación y base multiusuario | En curso (esquemas Zod y migración de tablas)      |
| 2    | Perfil y gestión de mascotas      | En curso (CRUD implementado y migrado)             |
| 3    | Catálogo de ejercicios            | Implementada                                       |
| 4    | Registros de entrenamiento        | Implementada (turnos: ver «4+»)                    |
| 4+   | Planificación diaria por turnos   | Implementada y verificada a mano (E1–E8)           |
| 5    | Panel de progreso                 | En curso: página Estadísticas; el resto, pendiente |
| 6    | Preparación para producción       | No iniciada                                        |

---

## Fase 0 — Cimientos

**Objetivo**: base técnica reproducible sobre la que construir.

**Alcance**

- Monorepo con npm workspaces (`shared`, `server`, `client`).
- React, TypeScript, Vite, Express y PostgreSQL (sin ORM).
- Variables de entorno validadas con Zod, migraciones con `node-pg-migrate` y `GET /api/health`.
- Lint, formato, typecheck y, desde la preparación de la Fase 1, pruebas con Vitest y Supertest.

**Criterios de aceptación**

- [x] `typecheck`, `lint`, `format:check` y `build` pasan.
- [x] `npm run dev` arranca API (:3000) y web (:5173).
- [x] `/api/health` devuelve 200 con BD disponible, directamente y a través del proxy de Vite.
- [x] `.env` ignorado por Git; solo se versiona `.env.example`.
- [x] Pruebas automáticas de `/api/health` (200 y 503) sin BD real.
- [ ] Comprobación manual de la respuesta 503 con la BD caída (pendiente; solo cubierta por test automático).
- [ ] Probar `migrate:down` y `migrate:up` en una BD de desarrollo (opcional, pendiente).

---

## Fase 1 — Autenticación y base multiusuario

**Objetivo**: usuarios que se registran, inician y cierran sesión de forma segura, y una base que
garantiza el aislamiento de datos entre usuarios.

**Alcance**

- Registro, inicio y cierre de sesión.
- Sesiones almacenadas en el servidor y cookies seguras.
- Hash de contraseñas con Argon2id.
- Validación de entradas con Zod (esquemas en `shared`).
- Protección CSRF, limitación de intentos y tratamiento uniforme de errores.
- Pruebas de autenticación y de aislamiento entre usuarios.

**Fuera de alcance**: mascotas, ejercicios y registros de entrenamiento.

**Decisiones técnicas [DECIDIDO] (acordadas el 2026-10-24; implementación en curso, ver "Avance")**

1. **Sesiones propias en PostgreSQL**: identificador aleatorio de 32 bytes; en la BD se guarda solo
   su hash SHA-256. Se genera un identificador nuevo en cada registro o login (anti-fijación) y el
   logout borra la fila. Caducidad: **7 días de inactividad y 30 días de duración máxima**; sin
   "recordarme".
2. **Cookie** `HttpOnly`, `SameSite=Lax`, `Path=/`, y `Secure` (con prefijo `__Host-`) en producción.
3. **Argon2id con `@node-rs/argon2`** (parámetros más exigentes que el mínimo de OWASP, ver
   `docs/architecture.md`; con rehash al iniciar sesión si cambian).
   Contraseña de 12 a 128 caracteres, sin reglas de composición, y **rechazo de contraseñas comunes
   con una lista local**.
4. **CSRF**: token aleatorio por sesión (guardado en la fila) enviado en la cabecera `X-CSRF-Token`
   en las peticiones que cambian estado, más comprobación de `Origin`. Las rutas anónimas exigen
   `Origin` permitido y `Content-Type: application/json`.
5. **Orígenes permitidos**: `http://localhost:5173` en desarrollo y un origen explícito en producción.
   Sin CORS; Helmet para las cabeceras de seguridad.
6. **Rate limiting** con `express-rate-limit` y almacén **en memoria** (una sola instancia; pasar a
   PostgreSQL en la Fase 6 si hace falta). Límites **por IP** y **por combinación correo/IP**, sin
   bloqueo de cuentas. `TRUST_PROXY` desactivado por defecto y configurable al desplegar.
7. **Registro con correo ya existente**: responde `409 EMAIL_TAKEN`. Se acepta que permite
   enumerar cuentas (mitigado por el rate limiting) hasta que el registro responda siempre igual
   (la verificación por correo ya existe; ver "Avance"). El
   **login** sí es genérico (`INVALID_CREDENTIALS`) y con tiempos equivalentes.
8. **Usuario**: solo correo (`citext`, único) y contraseña; el nombre se añade después.
9. **Registro de seguridad**: se registran fallos de login y límites alcanzados con un identificador
   de correo con hash; nunca contraseñas ni hashes.
10. **Autorización en el servidor**: el usuario sale siempre de la sesión; nunca de datos del cliente.
11. **Interfaz mínima**: registro, login y una página protegida.
12. **Pruebas de integración** contra una base independiente `dogapp_test` (ver "Pruebas
    automáticas"), con guardas que impiden usar la base de desarrollo.

**Avance**

- [x] Esquemas Zod de registro y login en `shared/src/auth.ts` (con tests).
- [x] Migración `create-users-and-sessions`: tablas `users` y `sessions` con sus restricciones e
      índices, y `down` protegido (bloquea las tablas y no las borra si contienen filas). Aplicada en
      `dogapp_dev` y en `dogapp_test`.
- [x] Tests de integración del esquema (`usersSessionsSchema.int.test.ts`).
- [x] Fundamentos sin HTTP (`server/src/auth/`): hash Argon2id, lista de contraseñas comunes,
      identificador de sesión y token CSRF, y política de sesión (30 días / 7 días / 5 minutos).
      Se usan desde las rutas de autenticación; parámetros en `docs/architecture.md`.
- [x] Repositorios de usuarios y sesiones y servicio de autenticación (`register`, `login`, `logout`,
      `resolveSession`), con transacciones y caducidad por el reloj de PostgreSQL; detalle en
      `docs/architecture.md`.
- [x] Seguridad HTTP del registro (Etapa 3): `APP_ORIGIN` validado, Helmet con CSP de API JSON,
      `Cache-Control: no-store` en `/api/auth`, comprobación exacta de `Origin` en los métodos que
      cambian estado (antes de procesar el cuerpo), `Content-Type: application/json` obligatorio,
      validación Zod con errores seguros (`details`), escritura de la cookie de sesión
      (`dogapp_sid` / `__Host-dogapp_sid`, persistente) y registro de seguridad con lista blanca.
- [x] `POST /api/auth/register` (201 **sin sesión ni cookie**, con `emailSent`; 409 correo duplicado; 400 contraseña común o
      cuerpo inválido; 403 `Origin`; 415 tipo de contenido; 500 genérico), con tests unitarios y de
      integración.
- [x] Autenticación HTTP completa (Etapa 4): lectura estricta de la cookie (rechaza duplicadas,
      malformadas, no canónicas y la del otro entorno), `requireAuth`, `requireCsrf` (`X-CSRF-Token`
      comparado en tiempo constante, además de `Origin` exacto), `POST /api/auth/login` (respuesta
      idéntica para cuenta inexistente y contraseña incorrecta), `GET /api/auth/session`,
      `POST /api/auth/logout` y revocación de la sesión previa del navegador al iniciar
      sesión. Con tests unitarios y de integración.
- [x] Rate limiting en memoria: 5 registros/hora por IP, 10 peticiones de login/15 min por IP y 5
      fallos/15 min por correo + IP (429 genérico con `Retry-After` y cabeceras estándar), y
      `TRUST_PROXY` (`false` por defecto; solo `false` o un número de saltos de 1 a 10).
      **Limitaciones:** el almacén es por proceso y se vacía al reiniciar; antes de ejecutar varias
      instancias hará falta un almacén compartido. Por sí solo no es una solución de producción completa.
- [x] Registro de seguridad de fallos de autenticación con `LOG_HASH_KEY` (HMAC-SHA-256 del correo,
      16 caracteres hexadecimales; obligatoria en producción, efímera en desarrollo y pruebas). La IP
      solo se registra en `login_failed`, `rate_limited` y `csrf_rejected`.
- [x] Limpieza periódica de sesiones caducadas (cada hora y al arrancar; temporizador `unref`, parado
      al cerrar el servidor, un fallo no tumba el proceso).
- [x] Tests de autenticación y de aislamiento entre usuarios y sesiones (cookies, CSRF cruzado,
      revocación). El aislamiento de datos de negocio se probará con las primeras funciones privadas
      (Fase 2).
- [x] Verificación de cuentas por correo (Etapa 5), con tests unitarios y de integración:
  - Migración reversible `add-email-verification` (`users.email_verified_at` y tabla de tokens con
    solo el hash SHA-256, un único token activo por usuario, `down` protegido). **Aplicada en
    `dogapp_dev` y en `dogapp_test`.**
  - El registro crea la cuenta sin verificar y no crea sesión; el login rechaza (403
    `EMAIL_NOT_VERIFIED`) a las cuentas sin verificar con la contraseña correcta; una sesión de una
    cuenta sin verificar nunca se resuelve.
  - `POST /api/auth/verify-email` (acción explícita, nunca por GET; token de 24 h, un solo uso,
    consumo atómico) y `POST /api/auth/verification/resend` (genérico, en segundo plano, con
    enfriamiento de 60 s, invalida los enlaces anteriores y con límites de peticiones).
  - Correo HTML y de texto de Evolución Canina, enviado mediante la interfaz `Mailer` (adaptador de
    Resend, desactivado si no hay credenciales).
  - Página `/verify-email` del cliente (el token viaja en el fragmento de la URL).
- [ ] **Configurar Resend para poder probar el envío real** (no hecho): cuenta y clave de API, dominio
      remitente verificado (SPF/DKIM), `EMAIL_FROM`, y, para mostrar el logotipo, una URL pública https en
      `EMAIL_LOGO_URL`. Ver README. No se ha enviado ningún correo real. El logotipo definitivo ya está en la aplicación (`client/src/assets/brand/`), pero falta publicarlo en una URL pública https para `EMAIL_LOGO_URL` antes de enviar correos reales; mientras tanto la cabecera del correo usa el nombre como texto.
- [ ] Decidir si el registro pasa a responder siempre igual (sin revelar si un correo existe) y avisa por
      correo a las cuentas existentes (plantilla "ya tienes una cuenta"). Hoy responde 409.
- [ ] Interfaz mínima (registro, login y página protegida): solo existe la página `/verify-email`; su
      enlace "Iniciar sesión" apunta a `/login`, que aún no existe.
- [ ] **Antes de desplegar públicamente:** almacén compartido para los límites si hay varias
      instancias, configuración de `TRUST_PROXY` acorde a la infraestructura, política de retención
      de logs con IP y el resto de la Fase 6. La API no está lista para producción.

Detalle de las tablas: `users.updated_at` lo mantiene la aplicación (sin trigger);
`sessions.expires_at` es la caducidad absoluta (30 días) y la de inactividad (7 días) se calcula con
`last_activity_at`.

**Fuera de alcance (no implementar)**: recuperación de contraseña, cambio de correo, roles
administrativos y bloqueo de cuenta.

**Criterios de aceptación**

- Registro, login y logout funcionan; la contraseña nunca se guarda ni se registra en claro.
- Las rutas protegidas devuelven 401 sin sesión válida.
- Las peticiones que cambian estado sin token CSRF válido se rechazan.
- El rate limiting bloquea tras el umbral definido.
- Los mensajes de error no distinguen entre "usuario inexistente" y "contraseña incorrecta".
- Tests de autenticación y de aislamiento entre usuarios pasan; `typecheck`, `lint`, `format:check`
  y `build` pasan.

---

## Fase 2 — Perfil y gestión de mascotas

**Objetivo**: cada usuario gestiona sus propias mascotas.

**Alcance**

- CRUD de mascotas del usuario autenticado.
- Nombre, fecha de nacimiento y datos básicos.
- Edad calculada a partir de la fecha de nacimiento (no se almacena).

**Decisiones [DECIDIDO] (acordadas el 2026-10-28)**

1. **Datos de la mascota**: nombre (obligatorio, 1–60 caracteres), raza (≤80), fecha de nacimiento
   (real, ≥ 1990-01-01 y no futura), peso en kg (> 0 y ≤ 150, hasta dos decimales), sexo (`macho` o
   `hembra`) y observaciones (≤2000). Todo opcional salvo el nombre. La fotografía de perfil se añadió después (ver más abajo).
2. **Eliminación definitiva con confirmación** (borrado físico, `DELETE`). Sustituye a la idea
   inicial de archivar. Se mantiene en la Fase 4: al eliminar una mascota también se elimina su
   historial de entrenamientos (cascada), y la interfaz lo avisa antes de confirmar.
3. **Límite de 50 mascotas por usuario** (409 `PET_LIMIT_REACHED`).
4. **Aislamiento**: el propietario sale siempre de la sesión; toda consulta filtra por `user_id` y una
   mascota ajena responde igual que una inexistente (404). `ON DELETE CASCADE` desde `users`.

**Avance**

- [x] Esquemas Zod compartidos (`shared/src/pets.ts`), repositorio y API `/api/pets` (`GET` y `POST`
      en la colección; `GET`, `PUT` y `DELETE` en `/:petId`). Sesión obligatoria y, en las que
      cambian estado, CSRF y Origin. Con tests unitarios y de integración.
- [x] Migración `create-pets` (reversible; el `down` se niega a borrar si hay filas).
      Aplicada en `dogapp_dev` y en `dogapp_test`; los tests de integración de mascotas
      (`pets.int.test.ts`) pasan.
- [x] Interfaz: listado, alta, ficha, edición y eliminación con confirmación; «Mis mascotas» activo en
      el menú y contador real en el inicio.
- [ ] Formato de la edad (años y meses, semanas para cachorros...): **[PENDIENTE]**; hoy solo se muestra la
      fecha de nacimiento.
- [ ] Fecha de nacimiento aproximada o desconocida: **[PENDIENTE]**.
- [x] Fotografía de la mascota (JPEG, PNG o WebP, ≤ 512 KB): recorte cuadrado y procesamiento en el
      navegador, almacenamiento en PostgreSQL (`pet_photos`) y `GET`/`PUT`/`DELETE`
      `/api/pets/:petId/photo`. Probada con tests unitarios y con integración en `dogapp_test`. Migración **aplicada también en `dogapp_dev`** (13 de noviembre de 2026; 9 migraciones). **Pendiente** probarla con un teléfono físico y visualmente contra `dogapp_dev` con una fotografía real (las capturas usaron datos simulados).
- [ ] Página de perfil de la persona usuaria.

**Criterios de aceptación**

- Un usuario solo ve y modifica sus mascotas (con test de aislamiento).
- La edad se calcula correctamente, incluidos los casos límite (cumpleaños, 29 de febrero) cuando se
  muestre.

---

## Fase 3 — Catálogo de ejercicios

**Objetivo**: catálogo de ejercicios de adiestramiento (predefinidos y personalizados), preparado para
que la Fase 4 registre sesiones por mascota y ejercicio.

**Decisiones [DECIDIDO] (acordadas el 2026-10-28)**

1. **Catálogo común y personalizado**: ejercicios predefinidos globales (de solo lectura para todos) y
   ejercicios personalizados que pertenecen a una persona. Se guardan en la misma tabla
   (`exercises`): `user_id` nulo = predefinido (con `slug` estable); con valor = personalizado (sin
   `slug`), garantizado por una restricción. Los predefinidos nunca se modifican desde la API.
2. **Niveles**: cada ejercicio tiene de uno a tres niveles (`facil`, `intermedio`, `avanzado`) en
   `exercise_levels`, con instrucciones y criterio de éxito propios. No hay indicador de «dominado»:
   completar un nivel no implica dominar el ejercicio en todos los contextos.
3. **Sin tabla de asignación a mascotas**: el catálogo no se duplica por perro. En la Fase 4 cada
   sesión se asociará a una mascota (`pets.id`) y a un nivel (`exercise_levels.id`); esa fila ya
   expresa la relación. Los niveles conservan su id al editar un ejercicio.
4. **Campos**: nombre (1–80), categoría (`obediencia`, `correa`, `soledad`, `objetos`,
   `socializacion`), descripción opcional (≤1000) y, por nivel, instrucciones (≤2000) y criterio de
   éxito (≤500).
5. **Catálogo inicial**: 15 ejercicios (3 por categoría) con sus 3 niveles, cargados por la propia
   migración de forma idempotente. Es una propuesta inicial, no un catálogo cerrado. Refuerzo
   positivo y progresión gradual; los de soledad avisan de que se avanza solo con el perro relajado.
6. **Eliminación de personalizados**: definitiva y con confirmación, salvo que algún nivel tenga
   sesiones de entrenamiento (Fase 4): entonces se rechaza con 409 `EXERCISE_IN_USE`.
7. **Límite de 100 ejercicios personalizados por usuario** (409 `EXERCISE_LIMIT_REACHED`).

**Avance**

- [x] Esquemas Zod compartidos (`shared/src/exercises.ts`), repositorio y API `/api/exercises`
      (`GET` y `POST` en la colección; `GET`, `PUT` y `DELETE` en `/:exerciseId`). Sesión obligatoria y,
      en las que cambian estado, CSRF y Origin. Un predefinido o un ejercicio ajeno responde 404 al
      modificar o eliminar.
- [x] Migración `create-exercises` (reversible; el `down` se niega a borrar si hay ejercicios
      personalizados). Aplicada en `dogapp_dev` y en `dogapp_test`; los tests de integración
      (`exercises.int.test.ts`) pasan en `dogapp_test` en la última ejecución comunicada. Nota:
      `npm run test:int` aplica las migraciones pendientes en `dogapp_test` al arrancar.
- [x] Interfaz: «Ejercicios» activo en el menú; listado con catálogo predefinido y ejercicios propios
      diferenciados, búsqueda por nombre y filtros por categoría y dificultad; ficha con los niveles;
      alta, edición y eliminación con confirmación de ejercicios personalizados.
- [x] Ejercicios con sesiones asociadas: decidido en la Fase 4, **se impide** la eliminación del
      ejercicio y quitar un nivel con sesiones (409 `EXERCISE_IN_USE`); no se archiva.
- [ ] Revisión del contenido del catálogo inicial por una persona especialista en adiestramiento
      (el texto es una propuesta).
- [ ] Búsqueda y filtros en el servidor (hoy se filtran en el cliente; el catálogo es pequeño).

**Criterios de aceptación**

- Un usuario solo ve los predefinidos y sus propios ejercicios, y solo modifica o elimina los suyos
  (con tests de aislamiento).
- Los predefinidos no se pueden modificar ni eliminar desde la API.

---

## Fase 4 — Registros de entrenamiento

**Objetivo**: registro diario del progreso por ejercicio.

**Decisiones [DECIDIDO] (acordadas en la especificación de la Fase 4)**

1. **Sesión**: usuario, mascota, **nivel** de un ejercicio (el ejercicio se deriva del nivel al
   escribir y se guarda en `exercise_id`, nunca lo envía el cliente), fecha, puntuación entera de 0 a 4
   y observaciones opcionales (≤1.000 caracteres). Sin duración ni repeticiones. Desde la migración de
   turnos tiene además un turno opcional (`shift`; ver «Planificación diaria por turnos»).
2. **Escala**: 0 no lo consigue, incluso con ayuda; 1 necesita mucha ayuda; 2 necesita ayuda parcial;
   3 casi siempre lo consigue, con algunos fallos; 4 cumple el criterio de éxito del nivel. La ausencia
   de sesión **no** es un 0 (no se generan sesiones ni ceros automáticos).
3. **Sesiones repetidas**: se permiten varias por mascota, ejercicio, nivel y día. **Sin restricción de
   unicidad** para las sesiones sin turno (`shift = NULL`, las de «Registrar sesión» y las anteriores a
   los turnos). (Sustituye a la idea inicial de «una puntuación por ejercicio y día».) Las sesiones
   **con turno** sí tienen una sola puntuación por mascota, ejercicio, fecha y turno.
4. **Fechas**: de hace 30 días a hoy, ambos incluidos, sin futuras, en `Europe/Madrid`; columna `date`
   (no `timestamp` UTC). Se valida igual al crear y al editar.
5. **Editar y eliminar** sesiones: permitido, con confirmación al eliminar.
6. **Borrados**: eliminar una mascota elimina su historial (cascada, con aviso expreso); no se puede
   eliminar un ejercicio personalizado ni quitar un nivel con sesiones (409 `EXERCISE_IN_USE`).
7. **Aislamiento**: `user_id` en cada sesión, FK compuesta `(pet_id, user_id)` hacia `pets` y 404
   uniforme para lo ajeno o inexistente.

**Avance** (detalle técnico en `docs/architecture.md`, «Registros de entrenamiento»)

- [x] Esquemas Zod y lógica de fechas de Madrid compartidos (`shared/src/trainingLogs.ts`,
      `trainingDates.ts`), repositorio, API `/api/training-logs` (alta, listado paginado por cursor con
      filtros, detalle, edición y borrado) y cambios de integridad en la edición y el borrado de
      ejercicios. Con tests unitarios.
- [x] Interfaz: `/app/historial` (filtros y paginación), formulario de alta y edición con la escala
      descrita, ficha de la sesión, y el historial en la ficha de cada mascota y de cada ejercicio.
      «Historial» activo en el menú.
- [x] Migración `create-training-logs` (reversible; el `down` se niega a borrar si hay sesiones).
      Aplicada en `dogapp_dev` y en `dogapp_test`. Los tests de integración
      (`trainingLogs.int.test.ts`) se ejecutaron contra `dogapp_test` y pasan en la última ejecución
      comunicada.
- [x] Sesiones de más de 30 días: se puede editar la puntuación y las observaciones sin cambiar la
      fecha; si la fecha cambia, debe estar entre hoy y hace 30 días (decidido tras la revisión funcional).
- [ ] Los filtros del historial y las páginas cargadas no se conservan en la URL (al volver desde una
      sesión se parte de cero); «Ver» y «Editar» desde la ficha de una mascota o ejercicio sí vuelven a ella.
- [ ] Al eliminar una sesión desde el listado se recarga desde la primera página (se pierden las páginas
      ya cargadas con «Cargar más»).

**Criterios de aceptación**

- Puntuación fuera de 0–4 o no entera se rechaza.
- Varias sesiones del mismo ejercicio y día son válidas y no se fusionan.
- Un usuario no puede registrar sobre mascotas, ejercicios privados o niveles de otro, ni consultar,
  editar o eliminar sesiones ajenas.
- Fechas fuera de «hace 30 días – hoy» se rechazan, incluidos los días de cambio de hora y fin de año.
- Un ejercicio o nivel con sesiones no se puede eliminar.

_La semana de lunes a domingo en `Europe/Madrid` se calculará en la Fase 5, con los mismos criterios._

### Planificación diaria por turnos (ampliación de la Fase 4)

**Objetivo**: que cada mascota tenga un único plan de entrenamiento, común a los cuatro turnos del día, y
se pueda puntuar cada ejercicio de forma independiente en cada turno.

**Decisiones [DECIDIDO]**

1. **Turnos**: `casa` (contexto doméstico, sin hora), `manana`, `tarde` y `noche`, siempre en ese orden.
   Los cuatro están activos por defecto en las mascotas nuevas y se pueden activar y desactivar de forma
   independiente.
2. **Plan único y común**: cada mascota tiene una sola lista ordenada y reordenable de, como máximo,
   **30 ejercicios en total**. Cada ejercicio aparece en los cuatro turnos y en el mismo orden, y solo
   puede estar una vez en el plan. Lo propio de cada turno es su estado (activo o no) y sus puntuaciones.
   (Sustituye a la idea inicial de una lista por turno; ver la migración `unify-plan-across-shifts`.)
3. **Conservación**: desactivar un turno no borra el plan ni su historial; quitar un ejercicio del plan
   no borra sus registros.
4. **Una puntuación por mascota, ejercicio, fecha y turno.** Volver a puntuar actualiza el registro
   existente (operación idempotente, sin duplicados en solicitudes concurrentes). Sin registro no hay
   puntuación: nunca se crean ceros ni registros automáticos al cargar una pantalla.
5. **Nivel**: se elige con un selector y se sugiere el último nivel usado para ese ejercicio por esa
   mascota.
6. **Reglas de «Entrenar»**: no se admiten puntuaciones nuevas en un turno desactivado ni de un ejercicio
   que no esté en el plan. Las puntuaciones históricas de ejercicios retirados del plan se pueden editar
   desde Historial.
7. **Registros con turno**: solo se pueden modificar el nivel (del mismo ejercicio), la puntuación y las
   observaciones; mascota, fecha, turno y ejercicio son inmutables.
8. **Registros sin turno**: los anteriores a los turnos y los creados con «Registrar sesión» tienen
   `shift = NULL` («Sin turno»); no se les asigna ningún turno y mantienen sus reglas de edición.
9. **Interfaz**: el Historial tiene filtro por turno y etiqueta de turno en cada registro, y el menú
   tiene una entrada «Entrenar» (también hay un acceso desde la ficha de cada mascota).
10. **Errores**: HTTP 409 con `SHIFT_DISABLED`, `EXERCISE_NOT_IN_PLAN` y `PLAN_LIMIT_REACHED`. No se añade
    el evento de seguridad `plan_limit_reached`.
11. **Dos borrados con reglas distintas** (decidido tras la verificación manual E8): «Quitar puntuación» de
    «Entrenar» usa un `DELETE` específico
    (`/api/pets/:petId/day/:date/shifts/:shift/exercises/:exerciseId`) que aplica las mismas reglas que el
    `PUT` de puntuaciones (turno activo, ejercicio en el plan, hoy a hace 30 días). El Historial conserva
    `DELETE /api/training-logs/:id`, que sigue siendo **libre**: permite eliminar cualquier registro propio,
    independientemente de su fecha, de su turno o de que el ejercicio siga en el plan.

**Avance** (detalle técnico en `docs/architecture.md`, «Planificación diaria por turnos»)

Estado: **backend completo y probado; editor del plan y pantalla «Entrenar» implementados (probados con
tests unitarios y verificados a mano en un navegador real el 4 de noviembre de 2026 (E8); migraciones
aplicadas en `dogapp_dev`).**

Hecho:

- [x] Contratos compartidos (`shared/src/trainingShifts.ts` y `trainingPlan.ts`): turnos, reemplazo del
      plan, plan de una mascota, vista diaria y petición de puntuación, y los códigos de error 409. Con
      tests unitarios.
- [x] Migración `add-training-shifts` (tablas de turnos y plan, y columnas `exercise_id` y `shift` en
      `training_logs`) y migración `unify-plan-across-shifts` (plan común: sin columna `shift` en
      `pet_plan_items`, un ejercicio una vez por mascota y máximo de 30 reforzado en la base de datos),
      con tests estáticos y de integración. **Aplicadas en `dogapp_test` y, el 4 de noviembre de 2026, en
      `dogapp_dev`** (con copia de seguridad previa y ensayo en `dogapp_test`; los registros existentes
      quedaron con `shift = NULL`).
      La unificación pierde en qué turnos estaba cada ejercicio y el orden por turno; no toca el historial.
- [x] Adaptación de los registros existentes (`training_logs`): las respuestas incluyen `shift`,
      `exercise_id` se deriva del nivel en el SQL, `GET /api/training-logs` admite el filtro `shift` y la
      edición de registros con turno respeta la regla 7.
- [x] Los cuatro turnos se crean activos al dar de alta una mascota (misma sentencia que la mascota).
- [x] Repositorio y rutas del plan: `GET` y `PUT /api/pets/:petId/plan` (reemplazo transaccional con la
      mascota bloqueada, validación de acceso a cada ejercicio y 409 `PLAN_LIMIT_REACHED`).
- [x] Vista diaria `GET /api/pets/:petId/day?date=` (solo lectura): los mismos ejercicios y el mismo orden
      en los cuatro turnos, estado de cada turno, nivel sugerido, registros sin turno aparte y ejercicios
      retirados del plan que conservan registro.
- [x] Puntuación idempotente
      `PUT /api/pets/:petId/day/:date/shifts/:shift/exercises/:exerciseId`: rechaza turnos desactivados
      (`SHIFT_DISABLED`) y ejercicios fuera del plan (`EXERCISE_NOT_IN_PLAN`), sin tocar las puntuaciones
      de otros turnos, y conserva las reglas de fechas (hoy a hace 30 días) y de concurrencia.
- [x] **Borrado de puntuaciones en «Entrenar»**:
      `DELETE /api/pets/:petId/day/:date/shifts/:shift/exercises/:exerciseId` (204 sin cuerpo), con las
      mismas comprobaciones y el mismo orden que el `PUT` salvo lo que depende del cuerpo: sesión, CSRF, ruta,
      fechas (hoy a hace 30 días), mascota (404), ejercicio (404), turno activo (409 `SHIFT_DISABLED`),
      ejercicio en el plan (409 `EXERCISE_NOT_IN_PLAN`) y existencia de la puntuación (404). Solo borra la
      puntuación de ese turno, fecha y ejercicio. «Entrenar» lo usa (`removeScore` en `services/day.ts`); el
      Historial conserva el borrado libre `DELETE /api/training-logs/:id`. Con tests unitarios y de
      integración contra PostgreSQL real (32 tests nuevos; ver «Pruebas» más abajo), y comprobado a mano en un
      navegador real junto con «Recargar el día».
- [x] **Protección del entorno de pruebas de integración** (implementada y validada): el proyecto
      `integration` de Vitest solo se registra con `--project integration`, y las guardas exigen una base
      `*_test` que lleve el comentario `dogapp-disposable-test-db` (leído de la propia base) antes de migrar,
      revertir o vaciar nada. `dogapp_test` se recreó y se marcó el 4 de noviembre de 2026. Detalle en
      `docs/architecture.md`, «Protección de la base de pruebas».
- [x] Cliente: servicios `services/plan.ts` y `services/day.ts`, componentes `ScoreInput` y `ShiftBadge`,
      filtro y etiqueta de turno en Historial y edición de registros con turno con los campos
      inmutables bloqueados. `services/plan.ts` lo usa el editor del plan y `services/day.ts`, la pantalla
      «Entrenar».
- [x] **Editor del plan** (`/app/mascotas/:petId/plan`, con «Editar plan» en la ficha de la mascota):
      lista común de hasta 30 ejercicios con «Subir», «Bajar» y «Quitar» (sin arrastrar y soltar), añadir
      desde el catálogo (con búsqueda y filtros), contador «N / 30», interruptor independiente de cada
      turno, «Guardar cambios» (un único `PUT`, que reconstruye el borrador con la respuesta del servidor) y
      «Descartar cambios». Se puede guardar un plan vacío. Quitar un ejercicio o desactivar un turno no
      borra registros. Lógica de edición en `lib/planEdit.ts`; componentes en `components/plan/`.
- [x] **Protección de cambios sin guardar** del editor: el cliente pasa a un router de datos
      (`createBrowserRouter` + `RouterProvider`; las rutas siguen en `App.tsx`) para usar `useBlocker`, que
      detiene enlaces, Atrás/Adelante y `navigate()`; `beforeunload` cubre recarga y cierre de pestaña, y
      cerrar sesión pregunta antes de tocar la sesión. Un único aviso modal («Seguir editando» / «Salir sin
      guardar»), con fondo `inert`, foco atrapado y devuelto al cerrar, que se cierra solo si los cambios
      desaparecen. Ver `docs/architecture.md`.
- [x] **Pantalla «Entrenar»** (`/app/entrenar`, `/app/entrenar/:petId` y `/app/entrenar/:petId/:fecha`),
      con entrada «Entrenar» en el menú y botón «Entrenar» en la ficha de la mascota:
  - Selector de mascota inicial (`/app/entrenar`) y desplegable de mascota dentro de la pantalla.
  - Navegación por fechas de hoy a 30 días atrás (en `Europe/Madrid`); una fecha futura, anterior o
    inválida redirige a hoy.
  - Cuatro pestañas (Casa, Mañana, Tarde y Noche); la inicial es la del turno actual si es hoy
    (mañana 06:00–12:00, tarde 12:00–20:00, noche 20:00–06:00; Casa siempre se elige a mano y es la
    de partida en días anteriores).
  - Una tarjeta por ejercicio, con nivel, puntuación de 0 a 4 y observaciones, que se guarda por
    separado; el nivel inicial es el del registro, si no el sugerido, si no hay que elegirlo.
  - Turnos desactivados y ejercicios retirados del plan, en solo lectura; registros sin turno en una
    sección aparte.
  - «Quitar puntuación» con confirmación (solo en turnos activos), mediante el `DELETE` específico de
    «Entrenar», seguido de una recarga del día para recuperar el nivel sugerido.
  - Protección de cambios sin guardar (cambio de fecha o de mascota, enlaces, Atrás/Adelante, cierre de
    sesión y guardados en curso) y una única región de anuncios para lectores de pantalla.
- [x] Pruebas: unitarias e integración de plan, vista diaria, puntuación y migración. `npm test` dio el
      4 de noviembre de 2026 **2328 tests unitarios correctos** (98 archivos) y `npm run build` terminó bien.
      **Integración (4 de noviembre de 2026), contra PostgreSQL real (`dogapp_test`, recreada y marcada como
      desechable):** los **19 archivos** de integración se ejecutaron **individualmente** con
      `--project integration`: **440 tests superados y 0 fallidos** (17 archivos y 337 tests, más los dos
      archivos de `deleteScore`, con 103, que incluyen los 32 nuevos de `deleteScore` y de su ruta). **No se
      ha ejecutado una pasada completa de `npm run test:int`**, por lo que los 440 no son el resultado de una
      única ejecución. Tras ellas, `dogapp_test` quedó con la marca intacta, las 8 migraciones aplicadas y
      en orden, las tablas de aplicación vacías y sin restricciones temporales, tablas auxiliares ni
      conexiones abiertas; `dogapp_dev` no se modificó. Los 408 tests de la validación del 3 de noviembre ya no son una referencia actual. Son cifras puntuales de esas ejecuciones, no una garantía actual.
- [x] **Validación unitaria del 13 de noviembre de 2026:** 2841 tests en 131 archivos, correctos en 20 de 20 ejecuciones de la suite completa (10 con la CPU saturada a propósito), con `typecheck`, `lint`, `format:check` y `build` sin errores. No se repitió la integración (los cambios solo tocan el cliente).

Bloques de la interfaz «Entrenar» (E1–E8 son los bloques de trabajo de esta interfaz, no fases del
roadmap):

| Bloque | Contenido                                                                    | Estado                 |
| ------ | ---------------------------------------------------------------------------- | ---------------------- |
| E1     | Helpers de fechas (Madrid) y de borradores, con tests                        | Completado             |
| E2     | Tarjetas de ejercicio: editable y de solo lectura                            | Completado             |
| E3     | Pestañas accesibles de los cuatro turnos                                     | Completado             |
| E4     | Navegador de fechas y textos personalizables del aviso de cambios            | Completado             |
| E5     | Pantalla `TrainingDayPage`: carga (a), guardado y protección (b), quitar (c) | Completado             |
| E6     | Rutas, selector de mascota, menú y acceso desde la ficha                     | Completado             |
| E7     | Documentación y validaciones finales                                         | Completado             |
| E8     | Verificación manual en navegador real (`dogapp_dev` ya migrada)              | Completado (funcional) |

**E8 — verificación manual (4 de noviembre de 2026).** Realizada por la persona responsable del proyecto en
Chrome, en vista de escritorio y con emulación de vista móvil mediante las herramientas de desarrollo de
Chrome (sin teléfono físico), contra `dogapp_dev`. Cubre inicio de sesión, menú, «Mis mascotas», editor
del plan (apertura, ejercicios, turnos, protección de cambios sin guardar y guardado), «Entrenar»
(selector, pestañas, fechas, guardar, modificar y quitar puntuaciones, turnos desactivados y ejercicios
retirados) e Historial. Resultado: correcto, con una sola incidencia cosmética (H1). Es una verificación
manual, no automatizada, y no sustituye a los tests. **No consta verificación con lectores de pantalla
(NVDA, Narrador) ni con zoom**, y no hay resultado detallado caso por caso de las salidas protegidas de
«Entrenar» (cambio de fecha, de mascota, enlaces, Atrás y recarga).

Incidencias de la verificación manual:

- [x] **H1 (cosmética, resuelta):** en móvil la barra superior muestra la fecha abreviada con `formatTodayShort` («vie, 13 nov»), que cabe a 320 px, y `formatToday` (larga) solo desde `sm`. Comprobado visualmente el 13 de noviembre de 2026.

Pendiente (mejoras y decisiones, no implementado):

- [ ] **Verificación con lectores de pantalla** (NVDA, Narrador) y con zoom: sin constancia de que se haya
      realizado.
- [ ] **Pasada completa de `npm run test:int`** (los 19 archivos en una sola ejecución): no consta que se
      haya hecho; los 19 archivos se ejecutaron individualmente contra la base `dogapp_test` recreada.
- [ ] **Aislamiento por roles en PostgreSQL** (decisión pendiente): un rol de pruebas sin acceso a
      `dogapp_dev`. Hoy las dos bases están en el mismo servidor y solo las separan el nombre y la marca.
- [ ] El cliente no distingue 401 de 403 (`apiCall` los agrupa), así que «Entrenar» muestra el mismo mensaje
      neutral para ambos.
- [ ] El bundle del cliente supera los 500 kB de los que avisa Vite (558 kB, 158 kB comprimido, en el
      `build` del 4 de noviembre de 2026); no se ha medido si antes también lo hacía.
- [ ] Las dos tarjetas de solo lectura (`ReadOnlyEntryCard` y `DisabledShiftEntryCard`) tienen cierta
      duplicación; unificarlas es opcional y no se ha decidido.
- [ ] Textos de borrado: el de una mascota debe mencionar también su plan, y el de un ejercicio que sale de
      los planes.
- [ ] **[PROPUESTA]** Filtrar solo los registros «Sin turno» (hoy solo se ven al listar sin filtro de
      turno). No es un requisito acordado ni una funcionalidad comprometida.

---

## Fase 5 — Panel de progreso

**Objetivo**: resúmenes, evolución y visualización del historial.

**Decisiones [DECIDIDO] (Estadísticas, acordadas el 11 de noviembre de 2026)**

1. Las estadísticas se calculan **solo con registros reales** de `training_logs`. Un día o una semana sin
   registros se **excluye** (no cuenta como 0 ni se rellena); el 0 es una puntuación real y sí cuenta.
2. Vista **por mascota**, con filtro opcional por ejercicio y (en la API) por turno. Sin ejercicio
   seleccionado, la evolución es la **media diaria de toda la mascota**; con ejercicio, la de ese ejercicio.
3. Periodo por defecto de **30 días**; máximo de **366 días**.
4. Métricas: media de puntuación por día (con el número de puntuaciones que la forman) y, por semana de
   lunes a domingo en `Europe/Madrid`, días con actividad, número de puntuaciones y media.
5. Gráfica de línea en SVG propio, sin dependencias, con alternativa tabular accesible.

**Avance** (detalle en `docs/architecture.md`, «Estadísticas»)

- [x] API `GET /api/pets/:petId/stats?from&to&exerciseId&shift` (esquemas en
      `shared/src/trainingStats.ts`, `TrainingLogRepository.getStats`), con tests unitarios y un test de
      integración específico (`getStats.int.test.ts`, 11 tests correctos contra `dogapp_test`; **no** se
      ha hecho una pasada completa de `npm run test:int`).
- [x] Página `/app/estadisticas` (selectores de mascota, ejercicio y periodo; gráfica de evolución y resumen
      semanal; estados de carga, error y sin datos) y entrada «Estadísticas» activa en el menú. Probada con
      tests unitarios; **no verificada a mano en un navegador** ni con lectores de pantalla.
- [x] El Dashboard (`/app`) muestra datos reales de la mascota elegida, sin endpoints nuevos: tarjetas
      «Actividad» (puntuaciones y días con actividad) y «Progreso» (media) de los últimos 30 días, con la
      API de estadísticas; «Actividad reciente» (últimos 5 registros, con ejercicio, fecha, turno y
      puntuación), con el listado del Historial; y accesos rápidos a Entrenar, Historial y Estadísticas.
      Probado con tests unitarios; no verificado a mano en un navegador.
- [ ] Filtro por turno en la interfaz de Estadísticas (la API ya lo admite).

**Decisiones pendientes [PENDIENTE] — no inventar métricas**

- Otras métricas (rachas, ejercicios sin practicar, comparativas entre mascotas) y cómo se calcularían.
- Vista global (todas las mascotas a la vez).
- Rango libre de fechas en la interfaz (hoy hay cuatro periodos predefinidos).

**Criterios de aceptación**: los datos mostrados coinciden con los registros del usuario, respetan su
aislamiento y las semanas de la Fase 4 (cumplido para Estadísticas por mascota; ver los tests de
integración).

---

## Fase 6 — Preparación para producción

**Objetivo**: poner la aplicación en producción de forma segura.

**Alcance**

- Configuración segura de producción (variables, cookies `Secure`, cabeceras de seguridad, CORS/HTTPS).
- Despliegue, copias de seguridad y restauración probada de PostgreSQL.
- Observabilidad: logs estructurados sin datos sensibles, métricas y alertas básicas.
- CI (lint, typecheck, tests, build) y `npm audit`.
- Revisión final de seguridad.

**Decisiones pendientes [PENDIENTE]**: proveedor y arquitectura de despliegue, dominio y TLS,
política de backups y retención, herramienta de observabilidad.

**Criterios de aceptación**: despliegue reproducible, restauración de backup verificada y revisión de
seguridad sin hallazgos críticos abiertos.

---

## Marca y experiencia móvil

Trabajo transversal del 13 de noviembre de 2026 (detalle en `README.md`, «Marca e interfaz móvil», y en
`docs/architecture.md`).

- [x] **Logotipo definitivo** integrado por `BrandLogo.tsx`: PNG transparente para fondos claros, variante clara
      para la barra lateral oscura, favicons y `apple-touch-icon`. Originales en `docs/brand/`.
- [x] **Auditoría y correcciones de UI/UX móvil** (320, 375, 390, 430 y 768 px; Chrome real, API simulada): sin
      desbordes horizontales en las 58 combinaciones de pantalla y ancho medidas en la zona autenticada, zonas
      táctiles de 44 px, tarjeta del historial con la puntuación alineada, tabla de estadísticas sin columnas
      cortadas, rejillas con `grid-cols-1` y acciones de la ficha ordenadas.
- [x] **Protección de cambios sin guardar corregida** (`useUnsavedChangesGuard`): causa, solución y pruebas
      específicas descritas en `docs/architecture.md`.
- [ ] Verificación en un **teléfono físico**, con **lectores de pantalla** y con zoom: no realizada.
- [ ] Etiquetas de la barra inferior de 11 px y enlaces dentro de texto corrido por debajo de 44 px: aceptado de
      momento, sin decisión final.
- [ ] Favicon a 16 px poco legible; una variante simplificada requiere un diseño nuevo.
- [ ] **Recuperación de contraseña:** no existe (fuera de alcance de la Fase 1); por eso no hay pantalla que auditar.

## Decisiones transversales pendientes

- Idioma de la interfaz y de la documentación (hoy: español) e internacionalización futura.
- Política de datos personales (RGPD): exportación y eliminación de la cuenta.
- Alcance de la API: ¿solo uso por la web propia o API pública?
- Estrategia de CI y de ramas.

## Pendientes documentales

Desajustes detectados en la documentación que **no se corrigieron** al actualizarla tras la Tarea 3B (alcance
limitado a la planificación diaria). Se revisarán más adelante:

- `docs/architecture.md`: el título del documento dice «Arquitectura (Fase 0)», pero el contenido cubre
  hasta la Fase 4.
- `docs/architecture.md`: la sección «Autenticación: capa HTTP (Fase 1, Etapas 3 y 4)» describe `TRUST_PROXY`
  y `LOG_HASH_KEY` como «aplazados» («nada las usa aún»), pero ya están implementados (ver Fase 1, «Avance»).
- `docs/architecture.md`: la sección final «Pendiente para fases posteriores» (CI, autenticación y
  sesiones, modelo de datos definitivo) está obsoleta.

## Pruebas automáticas

Vitest y Supertest en `server/`. Las pruebas se ejecutan sin base de datos real ni `.env`
(inyección de `checkDatabase`) con `npm test`. Los tests de integración (`*.int.test.ts`, `npm run
test:int`) usan la base `dogapp_test`, con guardas que exigen un nombre acabado en `_test`, distinto de
`DATABASE_URL`, y la marca `dogapp-disposable-test-db` en el comentario de la base; el proyecto de integración
solo se ejecuta con `--project integration`. Eso exige lanzar Vitest desde `server/` (donde está
`server/vitest.config.ts`) o mediante los scripts de npm, que ya fijan ese contexto: ejecutarlo desde la
raíz u otro directorio puede usar otra configuración y no es equivalente. Las migraciones de prueba se
aplican con `npm run migrate:up:test`.
