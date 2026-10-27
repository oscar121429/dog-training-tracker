import { createHmac } from 'node:crypto';
import { LOG_HASH_KEY_MIN_LENGTH } from '../config/env.js';

export type EmailLogId = (email: string) => string;

// Identificador de un correo para los logs de seguridad: HMAC-SHA-256 con LOG_HASH_KEY, truncado a
// 16 caracteres hexadecimales (64 bits). Sirve para correlacionar intentos contra un mismo correo sin
// registrar el correo; sin la clave no se puede revertir con un diccionario (a diferencia de un
// SHA-256 simple). La clave no se imprime ni se registra nunca. Cambiarla (rotación) cambia todos los
// identificadores. El prefijo separa este uso de la clave de cualquier otro HMAC.
export const createEmailLogId = (key: string): EmailLogId => {
  if (key.length < LOG_HASH_KEY_MIN_LENGTH) {
    throw new Error(`LOG_HASH_KEY debe tener al menos ${LOG_HASH_KEY_MIN_LENGTH} caracteres`);
  }
  return (email) =>
    createHmac('sha256', key)
      .update(`email-log-id:v1:${email.trim().toLowerCase()}`)
      .digest('hex')
      .slice(0, 16);
};
