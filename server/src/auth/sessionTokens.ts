import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_ID_BYTES = 32;
export const CSRF_TOKEN_BYTES = 32;
// 32 bytes en base64url sin relleno = 43 caracteres.
const SESSION_ID_LENGTH = 43;

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const randomToken = (bytes: number): string => randomBytes(bytes).toString('base64url');

const sha256 = (data: Uint8Array | string): Buffer => createHash('sha256').update(data).digest();

// Identificador de sesión: 32 bytes aleatorios del CSPRNG del sistema, en base64url. Es lo único
// que viaja en la cookie; en la base de datos solo se guarda su hash.
export const generateSessionId = (): string => randomToken(SESSION_ID_BYTES);

// true solo para la codificación canónica de 32 bytes. Base64url admite varias cadenas de 43
// caracteres que decodifican a los mismos bytes (los bits sobrantes del último carácter); se
// rechazan las no canónicas para que cada sesión tenga una única representación válida.
export const isValidSessionId = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length !== SESSION_ID_LENGTH) return false;
  if (!SESSION_ID_PATTERN.test(value)) return false;
  return Buffer.from(value, 'base64url').toString('base64url') === value;
};

// SHA-256 de los 32 bytes del identificador, como Buffer de 32 bytes (columna sessions.id_hash).
// Lanza si el identificador no es válido: quien lo llame debe comprobarlo con isValidSessionId
// antes de consultar la base de datos.
export const hashSessionId = (sessionId: string): Buffer => {
  if (!isValidSessionId(sessionId)) {
    throw new TypeError('Identificador de sesión no válido');
  }
  return sha256(Buffer.from(sessionId, 'base64url'));
};

export interface NewSessionId {
  id: string;
  idHash: Buffer;
}

export const createSessionId = (): NewSessionId => {
  const id = generateSessionId();
  return { id, idHash: hashSessionId(id) };
};

// Token CSRF: aleatorio, independiente del identificador de sesión.
export const generateCsrfToken = (): string => randomToken(CSRF_TOKEN_BYTES);

// Comparación en tiempo constante. Se comparan los SHA-256 de ambas cadenas, que siempre miden lo
// mismo, para no depender de que las longitudes coincidan ni filtrarlas.
export const constantTimeEqual = (a: string, b: string): boolean =>
  timingSafeEqual(sha256(a), sha256(b));

// Para validar el token CSRF recibido (dato no fiable): cualquier cosa que no sea texto no coincide.
export const csrfTokensMatch = (expected: string, provided: unknown): boolean =>
  typeof provided === 'string' && constantTimeEqual(expected, provided);
