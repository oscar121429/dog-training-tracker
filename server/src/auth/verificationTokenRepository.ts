import type { Queryable } from '../db/transaction.js';
import {
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
  VERIFICATION_TOKEN_TTL_SECONDS,
} from './verificationPolicy.js';

// Todas las decisiones de caducidad usan el reloj de PostgreSQL (now()), con desigualdades estrictas.

export type ReplaceTokenResult =
  { issued: true; expiresAt: Date } | { issued: false; reason: 'user_missing' | 'cooldown' };

export interface VerificationTokenRepository {
  // Crea el primer token de un usuario (registro). Debe ejecutarse en la misma transacción que la
  // creación del usuario. expires_at = now() + 24 h (reloj de PostgreSQL).
  create(input: { tokenHash: Buffer; userId: string }): Promise<{ expiresAt: Date }>;

  // Emite un token nuevo INVALIDANDO los anteriores sin consumir. Debe ejecutarse dentro de una
  // transacción: primero bloquea la fila del usuario (FOR UPDATE), de modo que dos solicitudes
  // simultáneas para el mismo usuario se ejecutan una detrás de otra, y la segunda ve el token de la
  // primera (enfriamiento) en lugar de crear un segundo enlace válido. Si el último token del usuario
  // se creó hace menos del enfriamiento, no emite nada.
  replaceUnconsumed(input: { tokenHash: Buffer; userId: string }): Promise<ReplaceTokenResult>;

  // Consume un token de un solo uso: ATÓMICO. Marca consumed_at solo si sigue sin consumir y no ha
  // caducado, y devuelve el usuario; dos consumos simultáneos del mismo token no pueden tener éxito
  // ambos (el segundo UPDATE espera al primero, vuelve a evaluar la condición y no encuentra fila).
  // Devuelve null si el token no existe, ya se usó, se invalidó o ha caducado: los cuatro casos son
  // indistinguibles. Debe ejecutarse en la misma transacción que la marca de correo verificado.
  consume(tokenHash: Buffer): Promise<{ userId: string } | null>;
}

export const createVerificationTokenRepository = (db: Queryable): VerificationTokenRepository => ({
  async create({ tokenHash, userId }) {
    const result = await db.query<{ expires_at: Date }>(
      `INSERT INTO email_verification_tokens (token_hash, user_id, expires_at)
       VALUES ($1, $2, now() + make_interval(secs => $3))
       RETURNING expires_at`,
      [tokenHash, userId, VERIFICATION_TOKEN_TTL_SECONDS],
    );
    const row = result.rows[0];
    if (!row) throw new Error('No se pudo crear el token de verificación');
    return { expiresAt: row.expires_at };
  },

  async replaceUnconsumed({ tokenHash, userId }) {
    const user = await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    if (user.rowCount !== 1) return { issued: false, reason: 'user_missing' };

    const recent = await db.query(
      `SELECT 1 FROM email_verification_tokens
       WHERE user_id = $1 AND created_at > now() - make_interval(secs => $2)
       LIMIT 1`,
      [userId, VERIFICATION_RESEND_COOLDOWN_SECONDS],
    );
    if ((recent.rowCount ?? 0) > 0) return { issued: false, reason: 'cooldown' };

    await db.query(
      'DELETE FROM email_verification_tokens WHERE user_id = $1 AND consumed_at IS NULL',
      [userId],
    );
    const inserted = await db.query<{ expires_at: Date }>(
      `INSERT INTO email_verification_tokens (token_hash, user_id, expires_at)
       VALUES ($1, $2, now() + make_interval(secs => $3))
       RETURNING expires_at`,
      [tokenHash, userId, VERIFICATION_TOKEN_TTL_SECONDS],
    );
    const row = inserted.rows[0];
    if (!row) throw new Error('No se pudo crear el token de verificación');
    return { issued: true, expiresAt: row.expires_at };
  },

  async consume(tokenHash) {
    const result = await db.query<{ user_id: string }>(
      `UPDATE email_verification_tokens SET consumed_at = now()
       WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > now()
       RETURNING user_id`,
      [tokenHash],
    );
    const row = result.rows[0];
    return row ? { userId: row.user_id } : null;
  },
});
