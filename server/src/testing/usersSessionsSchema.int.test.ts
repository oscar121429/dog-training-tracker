import { EMAIL_MAX_LENGTH } from '@dog-training/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readTestEnv } from './loadTestEnv.js';
import { migrateTestDatabase } from './prepareTestDatabase.js';
import {
  assertConnectedToTestDatabase,
  assertSafeTestDatabaseUrl,
  resetTestDatabase,
} from './testDatabase.js';

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const CHECK_VIOLATION = '23514';
const NOT_NULL_VIOLATION = '23502';

// La migración que estos tests revierten de forma explícita, sin depender de que sea la última.
const MIGRATION = '1793035573167_create-users-and-sessions';

const expectPgError = async (promise: Promise<unknown>, code: string): Promise<void> => {
  await expect(promise).rejects.toMatchObject({ code });
};

describe('esquema de users y sessions', () => {
  let pool: pg.Pool;

  const insertUser = async (email: string, passwordHash = 'hash-de-prueba'): Promise<string> => {
    const result = await pool.query<{ id: string }>(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id',
      [email, passwordHash],
    );
    return result.rows[0]?.id ?? '';
  };

  const insertSession = (
    userId: string,
    options: { idHash?: Buffer; csrfToken?: string; expiresInDays?: number } = {},
  ): Promise<unknown> =>
    pool.query(
      `INSERT INTO sessions (id_hash, user_id, csrf_token, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(days => $4::int))`,
      [
        options.idHash ?? Buffer.alloc(32, 1),
        userId,
        options.csrfToken ?? 'token-csrf-de-prueba',
        options.expiresInDays ?? 30,
      ],
    );

  const countRows = async (table: 'users' | 'sessions'): Promise<number> => {
    const result = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
    return result.rows[0]?.n ?? 0;
  };

  beforeAll(async () => {
    const { testUrl, developmentUrl } = readTestEnv();
    pool = new pg.Pool({
      connectionString: assertSafeTestDatabaseUrl(testUrl, { developmentUrl }),
    });
    await assertConnectedToTestDatabase(pool);
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
  });

  // Deja las tablas vacías: los tests de reversión terminan con filas insertadas y, si quedaran,
  // el siguiente migrate:down:test se negaría a revertir. resetTestDatabase solo actúa en bases *_test.
  afterAll(async () => {
    if (!pool) return;
    try {
      await resetTestDatabase(pool);
    } finally {
      await pool.end();
    }
  });

  describe('estructura', () => {
    const columnsOf = async (table: string) => {
      const result = await pool.query<{
        column_name: string;
        data_type: string;
        udt_name: string;
        is_nullable: string;
      }>(
        `SELECT column_name, data_type, udt_name, is_nullable
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position`,
        [table],
      );
      return result.rows.map((row) => ({
        name: row.column_name,
        type: row.data_type === 'USER-DEFINED' ? row.udt_name : row.data_type,
        nullable: row.is_nullable === 'YES',
      }));
    };

    it('users tiene las columnas esperadas', async () => {
      expect(await columnsOf('users')).toEqual([
        { name: 'id', type: 'uuid', nullable: false },
        { name: 'email', type: 'citext', nullable: false },
        { name: 'password_hash', type: 'text', nullable: false },
        { name: 'created_at', type: 'timestamp with time zone', nullable: false },
        { name: 'updated_at', type: 'timestamp with time zone', nullable: false },
        // Añadida por la migración de verificación de correo (Etapa 5): nula = sin verificar.
        { name: 'email_verified_at', type: 'timestamp with time zone', nullable: true },
      ]);
    });

    it('sessions tiene las columnas esperadas', async () => {
      expect(await columnsOf('sessions')).toEqual([
        { name: 'id_hash', type: 'bytea', nullable: false },
        { name: 'user_id', type: 'uuid', nullable: false },
        { name: 'csrf_token', type: 'text', nullable: false },
        { name: 'created_at', type: 'timestamp with time zone', nullable: false },
        { name: 'last_activity_at', type: 'timestamp with time zone', nullable: false },
        { name: 'expires_at', type: 'timestamp with time zone', nullable: false },
      ]);
    });

    it('users y sessions tienen exactamente los índices esperados, con sus columnas', async () => {
      const result = await pool.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes
         WHERE schemaname = 'public' AND tablename IN ('users', 'sessions')
         ORDER BY indexname`,
      );
      expect(result.rows).toEqual([
        {
          indexname: 'sessions_expires_at_idx',
          indexdef:
            'CREATE INDEX sessions_expires_at_idx ON public.sessions USING btree (expires_at)',
        },
        {
          indexname: 'sessions_pkey',
          indexdef: 'CREATE UNIQUE INDEX sessions_pkey ON public.sessions USING btree (id_hash)',
        },
        {
          indexname: 'sessions_user_id_idx',
          indexdef: 'CREATE INDEX sessions_user_id_idx ON public.sessions USING btree (user_id)',
        },
        {
          indexname: 'users_email_key',
          indexdef: 'CREATE UNIQUE INDEX users_email_key ON public.users USING btree (email)',
        },
        {
          indexname: 'users_pkey',
          indexdef: 'CREATE UNIQUE INDEX users_pkey ON public.users USING btree (id)',
        },
      ]);
    });

    it('users asigna id y fechas por defecto (id UUID y fechas cercanas a ahora)', async () => {
      const id = await insertUser('defaults@example.com');
      const result = await pool.query<{ recent: boolean; same: boolean }>(
        `SELECT
           (created_at BETWEEN now() - interval '1 minute' AND now() + interval '1 minute'
            AND updated_at BETWEEN now() - interval '1 minute' AND now() + interval '1 minute') AS recent,
           (created_at = updated_at) AS same
         FROM users WHERE id = $1`,
        [id],
      );
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(result.rows[0]).toEqual({ recent: true, same: true });
    });

    it('sessions asigna created_at y last_activity_at por defecto, cercanos a ahora', async () => {
      const userId = await insertUser('defaults-sesion@example.com');
      await insertSession(userId);
      const result = await pool.query<{ recent: boolean }>(
        `SELECT
           (created_at BETWEEN now() - interval '1 minute' AND now() + interval '1 minute'
            AND last_activity_at BETWEEN now() - interval '1 minute' AND now() + interval '1 minute'
            AND expires_at > created_at) AS recent
         FROM sessions`,
      );
      expect(result.rows).toEqual([{ recent: true }]);
    });
  });

  describe('users', () => {
    it('rechaza un correo repetido sin distinguir mayúsculas', async () => {
      await insertUser('Ana@Example.com');
      await expectPgError(insertUser('ana@example.COM'), UNIQUE_VIOLATION);
      expect(await countRows('users')).toBe(1);
    });

    it('acepta correos de 3 y de 254 caracteres', async () => {
      await insertUser('a@b');
      const longest = `${'a'.repeat(EMAIL_MAX_LENGTH - '@example.com'.length)}@example.com`;
      expect(longest).toHaveLength(EMAIL_MAX_LENGTH);
      await insertUser(longest);
      expect(await countRows('users')).toBe(2);
    });

    it('rechaza correos de menos de 3 y de más de 254 caracteres', async () => {
      await expectPgError(insertUser('a@'), CHECK_VIOLATION);
      await expectPgError(insertUser(''), CHECK_VIOLATION);
      const tooLong = `${'a'.repeat(EMAIL_MAX_LENGTH + 1 - '@example.com'.length)}@example.com`;
      expect(tooLong).toHaveLength(EMAIL_MAX_LENGTH + 1);
      await expectPgError(insertUser(tooLong), CHECK_VIOLATION);
      expect(await countRows('users')).toBe(0);
    });

    it('rechaza un hash de contraseña vacío o ausente', async () => {
      await expectPgError(insertUser('vacio@example.com', ''), CHECK_VIOLATION);
      await expect(
        pool.query('INSERT INTO users (email, password_hash) VALUES ($1, NULL)', [
          'nulo@example.com',
        ]),
      ).rejects.toMatchObject({ code: NOT_NULL_VIOLATION });
    });

    it('rechaza un correo nulo', async () => {
      await expect(
        pool.query('INSERT INTO users (email, password_hash) VALUES (NULL, $1)', ['hash']),
      ).rejects.toMatchObject({ code: NOT_NULL_VIOLATION });
    });
  });

  describe('sessions', () => {
    it('acepta un hash de 32 bytes y rechaza otras longitudes', async () => {
      const userId = await insertUser('sesion@example.com');
      await insertSession(userId, { idHash: Buffer.alloc(32, 7) });
      await expectPgError(insertSession(userId, { idHash: Buffer.alloc(31, 8) }), CHECK_VIOLATION);
      await expectPgError(insertSession(userId, { idHash: Buffer.alloc(33, 9) }), CHECK_VIOLATION);
      expect(await countRows('sessions')).toBe(1);
    });

    it('rechaza un hash de sesión repetido', async () => {
      const userId = await insertUser('repetido@example.com');
      await insertSession(userId);
      await expectPgError(insertSession(userId), UNIQUE_VIOLATION);
    });

    it('rechaza un token CSRF vacío', async () => {
      const userId = await insertUser('csrf@example.com');
      await expectPgError(insertSession(userId, { csrfToken: '' }), CHECK_VIOLATION);
    });

    it('rechaza una caducidad anterior a la creación', async () => {
      const userId = await insertUser('caduca@example.com');
      await expectPgError(insertSession(userId, { expiresInDays: -1 }), CHECK_VIOLATION);
    });

    it('rechaza una caducidad igual a la creación y acepta una posterior', async () => {
      const userId = await insertUser('igual@example.com');
      const insertWithDates = (idHash: Buffer, createdAt: string, expiresAt: string) =>
        pool.query(
          `INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, expires_at)
           VALUES ($1, $2, 'token', $3::timestamptz, $4::timestamptz)`,
          [idHash, userId, createdAt, expiresAt],
        );
      await expectPgError(
        insertWithDates(Buffer.alloc(32, 1), '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z'),
        CHECK_VIOLATION,
      );
      await insertWithDates(Buffer.alloc(32, 2), '2030-01-01T00:00:00Z', '2030-01-01T00:00:01Z');
      expect(await countRows('sessions')).toBe(1);
    });

    it('rechaza valores nulos en las columnas obligatorias', async () => {
      const userId = await insertUser('nulos@example.com');
      const base = { idHash: Buffer.alloc(32, 5), userId, csrf: 'token' };
      const insertRaw = (
        values: { idHash: Buffer | null; userId: string | null; csrf: string | null },
        expiresAt: string | null,
      ) =>
        pool.query(
          `INSERT INTO sessions (id_hash, user_id, csrf_token, expires_at)
           VALUES ($1, $2, $3, $4::timestamptz)`,
          [values.idHash, values.userId, values.csrf, expiresAt],
        );
      const expiresAt = '2999-01-01T00:00:00Z';
      // Funciones diferidas: cada consulta se lanza justo antes de esperarla.
      const cases = [
        () => insertRaw({ ...base, idHash: null }, expiresAt),
        () => insertRaw({ ...base, userId: null }, expiresAt),
        () => insertRaw({ ...base, csrf: null }, expiresAt),
        () => insertRaw(base, null),
      ];
      for (const attempt of cases) {
        await expectPgError(attempt(), NOT_NULL_VIOLATION);
      }
      expect(await countRows('sessions')).toBe(0);
    });

    it('rechaza una sesión de un usuario inexistente', async () => {
      await expectPgError(
        insertSession('00000000-0000-0000-0000-000000000000'),
        FOREIGN_KEY_VIOLATION,
      );
    });

    it('al eliminar un usuario se eliminan solo sus sesiones', async () => {
      const ana = await insertUser('ana@example.com');
      const luis = await insertUser('luis@example.com');
      await insertSession(ana, { idHash: Buffer.alloc(32, 1) });
      await insertSession(ana, { idHash: Buffer.alloc(32, 2) });
      await insertSession(luis, { idHash: Buffer.alloc(32, 3) });

      await pool.query('DELETE FROM users WHERE id = $1', [ana]);

      const remaining = await pool.query<{ user_id: string }>('SELECT user_id FROM sessions');
      expect(remaining.rows).toEqual([{ user_id: luis }]);
    });
  });

  describe('reversión protegida', () => {
    const tablesExist = async (): Promise<boolean> => {
      const result = await pool.query<{ users: string | null; sessions: string | null }>(
        `SELECT to_regclass('public.users') AS users, to_regclass('public.sessions') AS sessions`,
      );
      return result.rows[0]?.users !== null && result.rows[0]?.sessions !== null;
    };

    const appliedMigrations = async (): Promise<string[]> => {
      const result = await pool.query<{ name: string }>('SELECT name FROM pgmigrations');
      return result.rows.map((row) => row.name);
    };

    // Ejecuta el mecanismo real de node-pg-migrate sobre esta migración concreta.
    const revert = () => migrateTestDatabase('down', { quiet: true, file: MIGRATION });

    it('la migración consta como aplicada antes de las pruebas de reversión', async () => {
      expect(await appliedMigrations()).toContain(MIGRATION);
    });

    it('rechaza revertir un nombre de migración que no existe', async () => {
      await expect(
        migrateTestDatabase('down', { quiet: true, file: '0_no-existe' }),
      ).rejects.toThrow(/no existe en server\/migrations/);
    });

    it('no revierte la migración si users contiene filas', async () => {
      await insertUser('protegido@example.com');

      await expect(revert()).rejects.toThrow(/la tabla users contiene filas/);

      expect(await tablesExist()).toBe(true);
      expect(await appliedMigrations()).toContain(MIGRATION);
      const users = await pool.query<{ email: string }>('SELECT email FROM users');
      expect(users.rows).toEqual([{ email: 'protegido@example.com' }]);
    });

    it('no revierte la migración si sessions contiene filas', async () => {
      const userId = await insertUser('protegido2@example.com');
      await insertSession(userId, { idHash: Buffer.alloc(32, 4) });

      // sessions se comprueba antes que users, así que el mensaje es el de sessions.
      let message = '';
      try {
        await revert();
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).toMatch(/la tabla sessions contiene filas/);
      expect(message).not.toMatch(/la tabla users contiene filas/);

      expect(await tablesExist()).toBe(true);
      expect(await appliedMigrations()).toContain(MIGRATION);
      const sessions = await pool.query<{ user_id: string; id_hash: Buffer }>(
        'SELECT user_id, id_hash FROM sessions',
      );
      expect(sessions.rows).toHaveLength(1);
      expect(sessions.rows[0]?.user_id).toBe(userId);
      expect(sessions.rows[0]?.id_hash.equals(Buffer.alloc(32, 4))).toBe(true);
      expect(await countRows('users')).toBe(1);
    });
  });
});
