import type { Queryable } from '../db/transaction.js';
import {
  SESSION_ABSOLUTE_LIFETIME_SECONDS,
  SESSION_ACTIVITY_UPDATE_INTERVAL_SECONDS,
  SESSION_IDLE_TIMEOUT_SECONDS,
} from './sessionPolicy.js';

// Todas las decisiones de caducidad usan el reloj de PostgreSQL (now()), con desigualdades
// estrictas, y los plazos salen de sessionPolicy.ts. Nunca se consulta la hora de Node.

export interface SessionRecord {
  userId: string;
  email: string;
  csrfToken: string;
  createdAt: Date;
  lastActivityAt: Date;
  expiresAt: Date;
  // true si han pasado más de 5 minutos desde la última actividad (calculado por PostgreSQL).
  needsTouch: boolean;
}

export interface SessionRepository {
  // created_at, last_activity_at y expires_at salen del mismo now(): expires_at = now() + 30 días.
  create(input: {
    idHash: Buffer;
    userId: string;
    csrfToken: string;
  }): Promise<{ createdAt: Date; expiresAt: Date }>;
  // Solo devuelve sesiones válidas: expires_at > now() Y last_activity_at > now() - 7 días, Y de
  // un usuario con el correo verificado. Esto último es la barrera común de toda ruta autenticada:
  // aunque por algún error existiera una sesión de una cuenta sin verificar, nunca se resuelve.
  findValidByHash(idHash: Buffer): Promise<SessionRecord | null>;
  // Actualiza last_activity_at si han pasado más de 5 minutos. Repite las condiciones de validez en
  // el propio UPDATE: no reactiva sesiones caducadas ni siquiera entre la lectura y la escritura, y
  // nunca modifica expires_at ni created_at. Devuelve true si actualizó la fila.
  touch(idHash: Buffer): Promise<boolean>;
  deleteByHash(idHash: Buffer): Promise<boolean>;
  // Borra las sesiones caducadas por cualquiera de las dos reglas. Devuelve cuántas borró.
  purgeExpired(): Promise<number>;
}

interface SessionRow {
  user_id: string;
  email: string;
  csrf_token: string;
  created_at: Date;
  last_activity_at: Date;
  expires_at: Date;
  needs_touch: boolean;
}

export const createSessionRepository = (db: Queryable): SessionRepository => ({
  async create({ idHash, userId, csrfToken }) {
    const result = await db.query<{ created_at: Date; expires_at: Date }>(
      `INSERT INTO sessions (id_hash, user_id, csrf_token, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(secs => $4))
       RETURNING created_at, expires_at`,
      [idHash, userId, csrfToken, SESSION_ABSOLUTE_LIFETIME_SECONDS],
    );
    const row = result.rows[0];
    if (!row) throw new Error('No se pudo crear la sesión');
    return { createdAt: row.created_at, expiresAt: row.expires_at };
  },

  async findValidByHash(idHash) {
    const result = await db.query<SessionRow>(
      `SELECT s.user_id, u.email, s.csrf_token, s.created_at, s.last_activity_at, s.expires_at,
              s.last_activity_at < now() - make_interval(secs => $3) AS needs_touch
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id_hash = $1
         AND s.expires_at > now()
         AND s.last_activity_at > now() - make_interval(secs => $2)
         AND u.email_verified_at IS NOT NULL`,
      [idHash, SESSION_IDLE_TIMEOUT_SECONDS, SESSION_ACTIVITY_UPDATE_INTERVAL_SECONDS],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      userId: row.user_id,
      email: row.email,
      csrfToken: row.csrf_token,
      createdAt: row.created_at,
      lastActivityAt: row.last_activity_at,
      expiresAt: row.expires_at,
      needsTouch: row.needs_touch,
    };
  },

  async touch(idHash) {
    const result = await db.query(
      `UPDATE sessions SET last_activity_at = now()
       WHERE id_hash = $1
         AND expires_at > now()
         AND last_activity_at > now() - make_interval(secs => $2)
         AND last_activity_at < now() - make_interval(secs => $3)`,
      [idHash, SESSION_IDLE_TIMEOUT_SECONDS, SESSION_ACTIVITY_UPDATE_INTERVAL_SECONDS],
    );
    return result.rowCount === 1;
  },

  async deleteByHash(idHash) {
    const result = await db.query('DELETE FROM sessions WHERE id_hash = $1', [idHash]);
    return result.rowCount === 1;
  },

  async purgeExpired() {
    const result = await db.query(
      `DELETE FROM sessions
       WHERE expires_at <= now()
          OR last_activity_at <= now() - make_interval(secs => $1)`,
      [SESSION_IDLE_TIMEOUT_SECONDS],
    );
    return result.rowCount ?? 0;
  },
});
