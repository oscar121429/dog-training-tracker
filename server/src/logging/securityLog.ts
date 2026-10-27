// Registro de eventos de seguridad con LISTA BLANCA de campos.
//
// Solo se pueden registrar los campos declarados en SecurityLogFields. No existe ningún parámetro por
// el que pasar cuerpos, cabeceras, cookies, tokens, contraseñas ni hashes: aunque alguien lo
// intentara, el objeto de entrada se descarta salvo estas claves y cada una se valida y trunca.
// Cada evento es una línea JSON (los saltos de línea del contenido quedan escapados).

export type SecurityEvent =
  | 'origin_rejected'
  | 'unsupported_media_type'
  | 'validation_failed'
  | 'register_email_taken'
  | 'register_password_too_common'
  | 'register_succeeded';

const WARN_EVENTS: ReadonlySet<SecurityEvent> = new Set([
  'origin_rejected',
  'unsupported_media_type',
  'validation_failed',
  'register_email_taken',
  'register_password_too_common',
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
}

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

const defaultSink: SecurityLogSink = {
  info: (line) => console.log(line),
  warn: (line) => console.warn(line),
};

// Construye el objeto a registrar tomando SOLO las claves permitidas y validadas.
const pickAllowedFields = (fields: SecurityLogFields): Record<string, string | number> => {
  const picked: Record<string, string | number> = {};
  if (typeof fields.method === 'string' && METHOD_PATTERN.test(fields.method)) {
    picked.method = fields.method;
  }
  if (typeof fields.path === 'string') picked.path = fields.path.slice(0, MAX_PATH_LENGTH);
  if (Number.isInteger(fields.status)) picked.status = fields.status as number;
  if (typeof fields.userId === 'string' && UUID_PATTERN.test(fields.userId)) {
    picked.userId = fields.userId;
  }
  if (typeof fields.origin === 'string') picked.origin = fields.origin.slice(0, MAX_ORIGIN_LENGTH);
  return picked;
};

export const createSecurityLogger = (sink: SecurityLogSink = defaultSink): SecurityLogger => ({
  log(event, fields = {}) {
    const level = WARN_EVENTS.has(event) ? 'warn' : 'info';
    const line = JSON.stringify({
      time: new Date().toISOString(),
      level,
      event,
      ...pickAllowedFields(fields),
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
