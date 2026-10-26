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
}

export interface UserRepository {
  // Crea el usuario. Devuelve null si el correo ya existe (restricción UNIQUE sobre citext), sin
  // consulta previa y sin lanzar: ON CONFLICT DO NOTHING es atómico ante registros simultáneos y,
  // dentro de una transacción, no la deja abortada. El correo debe llegar ya normalizado por Zod.
  create(input: { email: string; passwordHash: string }): Promise<User | null>;
  findCredentialsByEmail(email: string): Promise<UserCredentials | null>;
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
      'SELECT id, email, password_hash FROM users WHERE email = $1',
      [email],
    );
    const row = result.rows[0];
    return row ? { id: row.id, email: row.email, passwordHash: row.password_hash } : null;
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
