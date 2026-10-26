// Política de sesiones: única fuente de las constantes de caducidad.
//
// La validez de una sesión la decide el reloj de la base de datos (now()) en las consultas SQL; las
// funciones de este módulo reciben la hora como parámetro y aplican exactamente la misma regla, para
// poder probarla y para calcular valores (p. ej. expires_at al crear la sesión).

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;

// Caducidad absoluta: desde la creación, nunca se amplía.
export const SESSION_ABSOLUTE_LIFETIME_DAYS = 30;
// Caducidad por inactividad: desde la última actividad registrada.
export const SESSION_IDLE_TIMEOUT_DAYS = 7;
// last_activity_at se actualiza como máximo una vez cada este intervalo (evita escribir en cada petición).
export const SESSION_ACTIVITY_UPDATE_INTERVAL_MINUTES = 5;

export const SESSION_ABSOLUTE_LIFETIME_MS = SESSION_ABSOLUTE_LIFETIME_DAYS * DAY_MS;
export const SESSION_IDLE_TIMEOUT_MS = SESSION_IDLE_TIMEOUT_DAYS * DAY_MS;
export const SESSION_ACTIVITY_UPDATE_INTERVAL_MS =
  SESSION_ACTIVITY_UPDATE_INTERVAL_MINUTES * MINUTE_MS;

// En segundos, para parámetros SQL (make_interval(secs => $n)) y para Max-Age de la cookie.
export const SESSION_ABSOLUTE_LIFETIME_SECONDS = SESSION_ABSOLUTE_LIFETIME_MS / SECOND_MS;
export const SESSION_IDLE_TIMEOUT_SECONDS = SESSION_IDLE_TIMEOUT_MS / SECOND_MS;
export const SESSION_ACTIVITY_UPDATE_INTERVAL_SECONDS =
  SESSION_ACTIVITY_UPDATE_INTERVAL_MS / SECOND_MS;

export interface SessionTimestamps {
  expiresAt: Date;
  lastActivityAt: Date;
}

// Caducidad absoluta de una sesión creada en `createdAt`.
export const computeExpiresAt = (createdAt: Date): Date =>
  new Date(createdAt.getTime() + SESSION_ABSOLUTE_LIFETIME_MS);

// Equivale a: expires_at > now AND last_activity_at > now - 7 días (desigualdades estrictas).
export const isSessionActive = (session: SessionTimestamps, now: Date): boolean =>
  session.expiresAt.getTime() > now.getTime() &&
  session.lastActivityAt.getTime() > now.getTime() - SESSION_IDLE_TIMEOUT_MS;

// Equivale a: last_activity_at < now - 5 minutos. No se evalúa la validez de la sesión aquí.
export const shouldTouchSession = (lastActivityAt: Date, now: Date): boolean =>
  lastActivityAt.getTime() < now.getTime() - SESSION_ACTIVITY_UPDATE_INTERVAL_MS;
