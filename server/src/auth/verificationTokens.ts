import { createHash, randomBytes } from 'node:crypto';

// Token de verificación de correo: 32 bytes aleatorios del CSPRNG del sistema en base64url (43
// caracteres). En la base de datos solo se guarda su SHA-256 (columna token_hash, 32 bytes): el token
// en claro únicamente existe en el correo enviado.

export const VERIFICATION_TOKEN_BYTES = 32;
const TOKEN_LENGTH = 43;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const generateVerificationToken = (): string =>
  randomBytes(VERIFICATION_TOKEN_BYTES).toString('base64url');

// true solo para la codificación canónica de 32 bytes (base64url admite varias cadenas de 43
// caracteres con los mismos bytes; se rechazan las no canónicas).
export const isValidVerificationToken = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length !== TOKEN_LENGTH) return false;
  if (!TOKEN_PATTERN.test(value)) return false;
  return Buffer.from(value, 'base64url').toString('base64url') === value;
};

// SHA-256 de los 32 bytes del token, como Buffer de 32 bytes. Lanza si el token no es válido: quien
// lo llame debe comprobarlo antes con isValidVerificationToken.
export const hashVerificationToken = (token: string): Buffer => {
  if (!isValidVerificationToken(token)) throw new TypeError('Token de verificación no válido');
  return createHash('sha256').update(Buffer.from(token, 'base64url')).digest();
};
