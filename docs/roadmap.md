# Roadmap

Plan de fases de `dog-training-tracker`: herramienta multiusuario de seguimiento del adiestramiento
canino (mascotas, ejercicios y registros diarios de progreso).

**Reglas de este documento**

- Lo marcado como **[PROPUESTA]** es una decisión técnica sugerida que se debe revisar antes de implementar.
- Lo marcado como **[PENDIENTE]** no está decidido: **no se implementa** hasta que se acuerde y se documente aquí.
- No se empieza una fase sin autorización expresa ni se adelanta trabajo de fases futuras.

## Resumen

| Fase | Nombre                            | Estado                                           |
| ---- | --------------------------------- | ------------------------------------------------ |
| 0    | Cimientos                         | Completada y validada (falta prueba de BD caída) |
| 1    | Autenticación y base multiusuario | En curso (esquemas Zod y migración de tablas)    |
| 2    | Perfil y gestión de mascotas      | En curso (CRUD implementado y migrado)           |
| 3    | Catálogo de ejercicios            | Implementada                                     |
| 4    | Registros de entrenamiento        | Registros hechos; turnos migrados solo en test   |
| 4+   | Planificación diaria por turnos   | Contratos y migración listos; falta el resto     |
| 5    | Panel de progreso                 | No iniciada; hay decisiones pendientes           |
| 6    | Preparación para producción       | No iniciada                                      |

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
      `EMAIL_LOGO_URL`. Ver README. No se ha enviado ningún correo real. El logotipo real de Evolución
      Canina aún no está en el proyecto: hay que preparar el recurso (URL pública https) antes de enviar
      correos reales; mientras tanto la cabecera del correo usa el nombre como texto.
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
   `hembra`) y observaciones (≤2000). Todo opcional salvo el nombre. Sin fotografía (fase posterior).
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
- [ ] Fotografía de la mascota (fase posterior) y página de perfil de la persona usuaria.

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

**Objetivo**: que cada mascota tenga un plan de entrenamiento por turno y se pueda puntuar cada ejercicio
de forma independiente en cada turno del día.

**Decisiones [DECIDIDO]**

1. **Turnos**: `casa` (contexto doméstico, sin hora), `manana`, `tarde` y `noche`, siempre en ese orden.
   Los cuatro están activos por defecto en las mascotas nuevas y se pueden activar y desactivar.
2. **Plan**: cada turno tiene una lista ordenada y reordenable de, como máximo, **30 ejercicios**. Un
   mismo ejercicio puede estar en varios turnos de una mascota, pero solo una vez en cada uno.
3. **Conservación**: desactivar un turno no borra su lista ni su historial; quitar un ejercicio del plan
   no borra sus registros.
4. **Una puntuación por mascota, ejercicio, fecha y turno.** Volver a puntuar actualiza el registro
   existente (operación idempotente, sin duplicados en solicitudes concurrentes). Sin registro no hay
   puntuación: nunca se crean ceros ni registros automáticos al cargar una pantalla.
5. **Nivel**: se elige con un selector y se sugiere el último nivel usado para ese ejercicio por esa
   mascota.
6. **Reglas de «Entrenar»**: no se admiten puntuaciones nuevas en un turno desactivado ni de un ejercicio
   que no esté en el plan de ese turno. Las puntuaciones históricas de ejercicios retirados del plan se
   pueden editar desde Historial.
7. **Registros con turno**: solo se pueden modificar el nivel (del mismo ejercicio), la puntuación y las
   observaciones; mascota, fecha, turno y ejercicio son inmutables.
8. **Registros sin turno**: los anteriores a los turnos y los creados con «Registrar sesión» tienen
   `shift = NULL` («Sin turno»); no se les asigna ningún turno y mantienen sus reglas de edición.
9. **Interfaz**: el Historial tendrá filtro por turno y etiqueta de turno en cada registro, y el menú una
   entrada «Entrenar».
10. **Errores**: HTTP 409 con `SHIFT_DISABLED`, `EXERCISE_NOT_IN_PLAN` y `PLAN_LIMIT_REACHED`. No se añade
    el evento de seguridad `plan_limit_reached`.

**Avance** (detalle técnico en `docs/architecture.md`, «Planificación diaria por turnos»)

Hecho:

- [x] Contratos compartidos (`shared/src/trainingShifts.ts` y `trainingPlan.ts`): turnos, reemplazo del
      plan, plan de una mascota, vista diaria y petición de puntuación, y los códigos de error anteriores.
      Con tests unitarios. El turno ya se usa en los registros de entrenamiento y en su filtro de
      consulta; los contratos específicos del plan, la vista diaria y la puntuación (`trainingPlan.ts`)
      y los tres códigos 409 **aún no están conectados a ninguna ruta ni pantalla**.
- [x] Migración `add-training-shifts` y su test estático. Validada con un ensayo transaccional (con
      `ROLLBACK`) y aplicada en `dogapp_test`; **no aplicada en `dogapp_dev`**.
- [x] Adaptación de los registros existentes (`training_logs`): las respuestas incluyen `shift`,
      `exercise_id` se deriva del nivel en el SQL, `GET /api/training-logs` admite el filtro `shift`
      (solo API, sin control visual) y la edición de registros con turno respeta la regla 7. Con tests
      unitarios y de integración, que pasan en `dogapp_test` en la última ejecución comunicada.

Pendiente (no implementado):

- [ ] Crear los cuatro turnos activos al dar de alta una mascota.
- [ ] Repositorios y rutas del backend: `GET` y `PUT /api/pets/:petId/plan`, vista diaria
      (`GET /api/pets/:petId/day`) y puntuación idempotente de un ejercicio en un turno.
- [ ] Interfaz: editor del plan, pantalla «Entrenar» (menú y ficha de mascota), filtro y etiqueta de turno
      en Historial.
- [ ] Textos de borrado: el de una mascota debe mencionar también su plan, y el de un ejercicio que sale de
      los planes.
- [ ] Aplicar `add-training-shifts` en `dogapp_dev` (con autorización expresa y cuando el código esté
      listo). Hasta entonces, la API de registros y el historial fallan contra `dogapp_dev`, porque el
      código ya consulta `exercise_id` y `shift`.
- [ ] **[PROPUESTA]** Filtrar solo los registros «Sin turno» (hoy solo se ven al listar sin filtro de
      turno). No es un requisito acordado ni una funcionalidad comprometida.

---

## Fase 5 — Panel de progreso

**Objetivo**: resúmenes, evolución y visualización del historial.

**Decisiones pendientes [PENDIENTE] — no inventar métricas**

- Qué métricas se muestran (media semanal, racha, ejercicios sin practicar...) y cómo se calculan.
- Periodos (semana, mes, rango libre) y vista por mascota o global.
- Qué hacer con días sin registro (¿cuentan como 0 o se excluyen?).
- Tipos de gráfico y accesibilidad.

**Criterios de aceptación**: se definen cuando se acuerden las métricas. Mínimo exigible: los datos
mostrados coinciden con los registros del usuario, respetan su aislamiento y las semanas de la Fase 4.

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

## Decisiones transversales pendientes

- Idioma de la interfaz y de la documentación (hoy: español) e internacionalización futura.
- Política de datos personales (RGPD): exportación y eliminación de la cuenta.
- Alcance de la API: ¿solo uso por la web propia o API pública?
- Estrategia de CI y de ramas.

## Pruebas automáticas

Vitest y Supertest en `server/`. Las pruebas se ejecutan sin base de datos real ni `.env`
(inyección de `checkDatabase`) con `npm test`. Los tests de integración (`*.int.test.ts`, `npm run
test:int`) usan la base `dogapp_test`, con guardas que exigen un nombre acabado en `_test`, distinto de
`DATABASE_URL`; las migraciones de prueba se aplican con `npm run migrate:up:test`.
