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
| 1    | Autenticación y base multiusuario | Pendiente de revisión de decisiones              |
| 2    | Perfil y gestión de mascotas      | No iniciada                                      |
| 3    | Catálogo de ejercicios            | No iniciada; hay decisiones pendientes           |
| 4    | Registros de entrenamiento        | No iniciada; hay decisiones pendientes           |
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

**Decisiones técnicas [PROPUESTA] (revisar antes de implementar)**

1. **Sesiones server-side en PostgreSQL**: identificador aleatorio criptográficamente seguro; en la
   BD se guarda solo su hash, no el valor de la cookie. Expiración absoluta y por inactividad.
2. **Cookie** `HttpOnly`, `SameSite` (Lax o Strict, a decidir) y `Secure` en producción.
3. **Argon2id** para contraseñas (librería y parámetros por decidir; se valorará `argon2` frente a
   alternativas y su compatibilidad con Windows/Node 22+).
4. **CSRF** adecuado al modelo de cookies: `SameSite` más token (doble envío o por sesión) en
   peticiones que cambian estado, y comprobación de `Origin`.
5. **Rate limiting** en registro e inicio de sesión (por IP y por cuenta), con almacén compartido si
   hubiera más de una instancia.
6. **Sin enumeración de usuarios**: mensajes y tiempos de respuesta equivalentes en login fallido,
   registro y recuperación.
7. **Autorización en el servidor**: toda consulta de datos de usuario filtra por el usuario de la
   sesión; nunca se confía en identificadores enviados por el cliente.
8. **Email con `citext`** (la extensión ya está habilitada) y restricción de unicidad.
9. **Pruebas** que verifiquen que un usuario no puede leer ni modificar recursos de otro.

**Decisiones pendientes [PENDIENTE]**

- ¿Verificación de email? ¿Recuperación de contraseña? (requieren envío de correo)
- Política de contraseñas (longitud mínima, lista de contraseñas filtradas).
- Duración de sesiones y política "recordarme".
- ¿Roles (p. ej. administrador) o solo usuarios iguales?
- Bloqueo de cuenta tras intentos fallidos.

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
- Archivar mascotas (no borrado físico); los registros históricos se conservan.
- Edad calculada a partir de la fecha de nacimiento (no se almacena).

**Decisiones pendientes [PENDIENTE]**

- Qué "datos básicos" exactos se guardan (raza, sexo, peso, foto, notas...).
- ¿Se puede restaurar una mascota archivada? ¿Se permite el borrado definitivo?
- Formato de la edad (años y meses, semanas para cachorros...).
- Fecha de nacimiento desconocida o aproximada.

**Criterios de aceptación**

- Un usuario solo ve y modifica sus mascotas (con test de aislamiento).
- Archivar no elimina datos asociados; las archivadas se excluyen del listado por defecto.
- La edad se calcula correctamente, incluidos los casos límite (cumpleaños, 29 de febrero).

---

## Fase 3 — Catálogo de ejercicios

**Objetivo**: crear y gestionar ejercicios de adiestramiento.

**Alcance**: crear, editar y archivar ejercicios. La forma de relacionarlos con usuarios o mascotas
depende de las decisiones pendientes.

**Decisiones pendientes [PENDIENTE] — no implementar hasta acordarlas**

- ¿Catálogo común, catálogo por usuario, o ambos (ejercicios base más personalizados)?
- ¿Un ejercicio se asigna a cada mascota o es global para el usuario?
- Campos del ejercicio (nombre, descripción, categoría, dificultad, orden...).
- ¿Se pueden archivar o borrar ejercicios con registros asociados?
- ¿Se parte de un catálogo inicial precargado? ¿Cuál?

**Criterios de aceptación** (provisionales, a concretar tras las decisiones)

- Un usuario solo accede a los ejercicios que le pertenecen o están compartidos según la regla acordada.
- Archivar un ejercicio conserva el historial de registros.

---

## Fase 4 — Registros de entrenamiento

**Objetivo**: registro diario del progreso por ejercicio.

**Alcance acordado**

- Puntuación de 0 a 4 por ejercicio.
- Como máximo una puntuación por ejercicio y día (según el modelo funcional que se defina).
- Semana de lunes a domingo y zona horaria `Europe/Madrid`.
- Validación de fechas, duplicados y pertenencia de los datos.

**Decisiones pendientes [PENDIENTE]**

- Significado de cada nivel 0–4 (escala descriptiva).
- La unicidad es por mascota, ejercicio y día (a confirmar).
- Si se pueden registrar fechas pasadas (¿hasta cuándo?) o futuras.
- Si se puede editar o borrar un registro y cómo se resuelve un duplicado (rechazar o actualizar).
- Notas, duración u otros campos opcionales por registro.
- Cómo se almacena el día: columna `date` calculada en `Europe/Madrid`, no `timestamp` UTC.
  Hay que probar los cambios de hora (marzo y octubre).

**Criterios de aceptación**

- Puntuación fuera de 0–4 o no entera se rechaza.
- Un segundo registro del mismo ejercicio y día no crea un duplicado.
- Un usuario no puede registrar sobre mascotas o ejercicios de otro.
- La semana se calcula de lunes a domingo en `Europe/Madrid`, incluidos días de cambio de hora y fin de año.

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
(inyección de `checkDatabase`). La Fase 1 añadirá pruebas de autenticación, que necesitarán decidir
cómo probar contra PostgreSQL (BD de prueba dedicada).
