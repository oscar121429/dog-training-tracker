// Registro de eventos de seguridad con LISTA BLANCA de campos, por evento.
//
// Solo se pueden registrar los campos declarados en SecurityLogFields y, además, cada evento admite
// únicamente los campos de EVENT_FIELDS: un campo no previsto para ese evento se descarta aunque
// sea válido (p. ej. la IP solo se registra en login_failed, rate_limited y csrf_rejected). No existe
// ningún parámetro por el que pasar cuerpos, cabeceras, cookies, tokens, contraseñas ni hashes, y
// cada valor se valida y trunca. Cada evento es una línea JSON (los saltos de línea del contenido
// quedan escapados).
//
// Finalidad de la IP: detectar y analizar intentos de fuerza bruta, abuso y ataques CSRF. Es un dato
// personal: solo se registra en esos tres eventos, no se usa para nada más y su retención debe
// definirse (limitarla al tiempo necesario para la seguridad) antes de producción (Fase 6). La IP es
// la que calcula Express (req.ip) según TRUST_PROXY; nunca se lee de cabeceras sin configuración.

export type SecurityEvent =
  | 'origin_rejected'
  | 'unsupported_media_type'
  | 'validation_failed'
  | 'register_closed'
  | 'register_email_taken'
  | 'register_password_too_common'
  | 'register_succeeded'
  | 'login_succeeded'
  | 'login_failed'
  | 'logout_succeeded'
  | 'csrf_rejected'
  | 'rate_limited'
  | 'rate_limit_store_failed'
  | 'session_revocation_failed'
  | 'session_purged'
  | 'session_purge_failed'
  | 'verification_email_sent'
  | 'verification_email_skipped'
  | 'verification_email_failed'
  | 'verification_resend_failed'
  | 'email_verified'
  | 'verification_token_rejected'
  | 'pet_limit_reached'
  | 'exercise_limit_reached';

const WARN_EVENTS: ReadonlySet<SecurityEvent> = new Set([
  'origin_rejected',
  'unsupported_media_type',
  'validation_failed',
  'register_closed',
  'register_email_taken',
  'register_password_too_common',
  'login_failed',
  'csrf_rejected',
  'rate_limited',
  'rate_limit_store_failed',
  'session_revocation_failed',
  'session_purge_failed',
  'verification_email_skipped',
  'verification_email_failed',
  'verification_resend_failed',
  'verification_token_rejected',
  'pet_limit_reached',
  'exercise_limit_reached',
]);

export interface SecurityLogFields {
  method?: string;
  // Ruta sin cadena de consulta.
  path?: string;
  status?: number;
  // Identificador interno (UUID) del usuario. Nunca el correo.
  userId?: string;
  // Valor de la cabecera Origin recibida (no es secreto), truncado.
  origin?: string;
  // IP del cliente según Express (req.ip). Solo en login_failed, rate_limited y csrf_rejected.
  ip?: string;
  // HMAC-SHA-256 truncado del correo (16 caracteres hexadecimales). Nunca el correo.
  emailId?: string;
  // Nombre del límite de peticiones que se agotó.
  limiter?: string;
  // Código del error (p. ej. el código de PostgreSQL o el nombre del error). Nunca su mensaje.
  errorCode?: string;
  // Número de filas afectadas en una operación de mantenimiento.
  count?: number;
}

type FieldName = keyof SecurityLogFields;

const COMMON_FIELDS: readonly FieldName[] = ['method', 'path', 'status'];

// Campos admitidos por evento, además de los comunes.
const EVENT_FIELDS: Record<SecurityEvent, readonly FieldName[]> = {
  origin_rejected: ['origin'],
  unsupported_media_type: [],
  validation_failed: [],
  register_closed: [],
  register_email_taken: [],
  register_password_too_common: [],
  register_succeeded: ['userId'],
  login_succeeded: ['userId'],
  login_failed: ['ip', 'emailId'],
  logout_succeeded: ['userId'],
  csrf_rejected: ['ip', 'userId'],
  rate_limited: ['ip', 'emailId', 'limiter'],
  // Fallo del almacén de contadores (PostgreSQL): solo el limitador y el código del error.
  rate_limit_store_failed: ['limiter', 'errorCode'],
  session_revocation_failed: ['errorCode'],
  session_purged: ['count'],
  session_purge_failed: ['errorCode'],
  // Verificación de correo. Nunca el correo, el token ni el enlace: solo el usuario interno (UUID) y
  // el código del error del proveedor.
  verification_email_sent: ['userId'],
  verification_email_skipped: ['userId'],
  verification_email_failed: ['userId', 'errorCode'],
  verification_resend_failed: ['errorCode'],
  email_verified: ['userId'],
  verification_token_rejected: [],
  pet_limit_reached: ['userId'],
  exercise_limit_reached: ['userId'],
};

export interface SecurityLogger {
  log(event: SecurityEvent, fields?: SecurityLogFields): void;
}

export interface SecurityLogSink {
  info(line: string): void;
  warn(line: string): void;
}

const MAX_PATH_LENGTH = 200;
const MAX_ORIGIN_LENGTH = 100;
const METHOD_PATTERN = /^[A-Z]{3,10}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Solo caracteres de una dirección IPv4 o IPv6 (incluida la forma ::ffff:1.2.3.4).
const IP_PATTERN = /^[0-9a-fA-F:.]{2,45}$/;
const EMAIL_ID_PATTERN = /^[0-9a-f]{16}$/;
const LIMITER_PATTERN = /^[a-z_]{1,40}$/;
const ERROR_CODE_PATTERN = /^[A-Za-z0-9_.-]{1,40}$/;

const defaultSink: SecurityLogSink = {
  info: (line) => console.log(line),
  warn: (line) => console.warn(line),
};

const matches = (value: unknown, pattern: RegExp): value is string =>
  typeof value === 'string' && pattern.test(value);

// Valida y normaliza cada campo; devuelve undefined si no es aceptable.
const sanitizeField = (name: FieldName, value: unknown): string | number | undefined => {
  switch (name) {
    case 'method':
      return matches(value, METHOD_PATTERN) ? value : undefined;
    case 'path':
      return typeof value === 'string' ? value.slice(0, MAX_PATH_LENGTH) : undefined;
    case 'origin':
      return typeof value === 'string' ? value.slice(0, MAX_ORIGIN_LENGTH) : undefined;
    case 'status':
      return Number.isInteger(value) ? (value as number) : undefined;
    case 'count':
      return Number.isInteger(value) && (value as number) >= 0 ? (value as number) : undefined;
    case 'userId':
      return matches(value, UUID_PATTERN) ? value : undefined;
    case 'ip':
      return matches(value, IP_PATTERN) ? value : undefined;
    case 'emailId':
      return matches(value, EMAIL_ID_PATTERN) ? value : undefined;
    case 'limiter':
      return matches(value, LIMITER_PATTERN) ? value : undefined;
    case 'errorCode':
      return matches(value, ERROR_CODE_PATTERN) ? value : undefined;
  }
};

// Construye el objeto a registrar tomando SOLO las claves permitidas para ese evento y validadas.
const pickAllowedFields = (
  event: SecurityEvent,
  fields: SecurityLogFields,
): Record<string, string | number> => {
  const picked: Record<string, string | number> = {};
  for (const name of [...COMMON_FIELDS, ...EVENT_FIELDS[event]]) {
    const value = sanitizeField(name, fields[name]);
    if (value !== undefined) picked[name] = value;
  }
  return picked;
};

// Código seguro de un error para el log: el code de PostgreSQL u otro código textual del error o, en
// su defecto, su nombre. Nunca el mensaje, que podría contener datos.
export const errorCodeOf = (error: unknown): string => {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    if (matches(code, ERROR_CODE_PATTERN)) return code;
    if (matches(error.name, ERROR_CODE_PATTERN)) return error.name;
  }
  return 'unknown';
};

export const createSecurityLogger = (sink: SecurityLogSink = defaultSink): SecurityLogger => ({
  log(event, fields = {}) {
    const level = WARN_EVENTS.has(event) ? 'warn' : 'info';
    const line = JSON.stringify({
      time: new Date().toISOString(),
      level,
      event,
      ...pickAllowedFields(event, fields),
    });
    try {
      sink[level](line);
    } catch {
      // Un fallo al escribir el log nunca debe interrumpir la petición.
    }
  },
});

// Campos de ruta de una petición Express, sin la cadena de consulta (que podría llevar datos).
export const requestLogFields = (req: {
  method: string;
  originalUrl: string;
}): SecurityLogFields => ({
  method: req.method,
  path: req.originalUrl.split('?')[0],
});
