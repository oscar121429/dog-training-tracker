import type { Queryable } from '../db/transaction.js';

// Usuario "público": nunca incluye el hash de la contraseña.
export interface User {
  id: string;
  email: string;
  createdAt: Date;
}

// Solo lo devuelve findCredentialsByEmail, y solo debe usarlo el servicio de autenticación en el login.
export interface UserCredentials {
  id: string;
  email: string;
  passwordHash: string;
  // true si el correo ya se verificó (users.email_verified_at no es nulo).
  emailVerified: boolean;
}

// Estado de un usuario para el reenvío de la verificación. Sin hash de contraseña.
export interface UserVerificationState {
  id: string;
  email: string;
  emailVerified: boolean;
}

export interface UserRepository {
  // Crea el usuario. Devuelve null si el correo ya existe (restricción UNIQUE sobre citext), sin
  // consulta previa y sin lanzar: ON CONFLICT DO NOTHING es atómico ante registros simultáneos y,
  // dentro de una transacción, no la deja abortada. El correo debe llegar ya normalizado por Zod.
  create(input: { email: string; passwordHash: string }): Promise<User | null>;
  findCredentialsByEmail(email: string): Promise<UserCredentials | null>;
  // Sin hash de contraseña: solo lo necesario para decidir si hay que (re)enviar la verificación.
  findByEmail(email: string): Promise<UserVerificationState | null>;
  // Marca el correo como verificado (idempotente: conserva la fecha de la primera verificación).
  // Debe ir en la misma transacción que el consumo del token. Devuelve true si el usuario existe.
  markEmailVerified(userId: string): Promise<boolean>;
  // Cambia el hash solo si sigue siendo `expectedHash` (no pisa un hash más reciente). Devuelve
  // true si actualizó la fila. Actualiza updated_at: lo mantiene la aplicación, no un trigger.
  updatePasswordHash(input: {
    userId: string;
    expectedHash: string;
    newHash: string;
  }): Promise<boolean>;
}

interface UserRow {
  id: string;
  email: string;
  created_at: Date;
}

interface CredentialsRow {
  id: string;
  email: string;
  password_hash: string;
  email_verified: boolean;
}

export const createUserRepository = (db: Queryable): UserRepository => ({
  async create({ email, passwordHash }) {
    const result = await db.query<UserRow>(
      `INSERT INTO users (email, password_hash)
       VALUES ($1, $2)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, email, created_at`,
      [email, passwordHash],
    );
    const row = result.rows[0];
    return row ? { id: row.id, email: row.email, createdAt: row.created_at } : null;
  },

  async findCredentialsByEmail(email) {
    const result = await db.query<CredentialsRow>(
      `SELECT id, email, password_hash, email_verified_at IS NOT NULL AS email_verified
       FROM users WHERE email = $1`,
      [email],
    );
    const row = result.rows[0];
    return row
      ? {
          id: row.id,
          email: row.email,
          passwordHash: row.password_hash,
          emailVerified: row.email_verified,
        }
      : null;
  },

  async findByEmail(email) {
    const result = await db.query<{ id: string; email: string; email_verified: boolean }>(
      `SELECT id, email, email_verified_at IS NOT NULL AS email_verified
       FROM users WHERE email = $1`,
      [email],
    );
    const row = result.rows[0];
    return row ? { id: row.id, email: row.email, emailVerified: row.email_verified } : null;
  },

  async markEmailVerified(userId) {
    const result = await db.query(
      `UPDATE users
       SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now()
       WHERE id = $1`,
      [userId],
    );
    return result.rowCount === 1;
  },

  async updatePasswordHash({ userId, expectedHash, newHash }) {
    const result = await db.query(
      `UPDATE users SET password_hash = $3, updated_at = now()
       WHERE id = $1 AND password_hash = $2`,
      [userId, expectedHash, newHash],
    );
    return result.rowCount === 1;
  },
});
