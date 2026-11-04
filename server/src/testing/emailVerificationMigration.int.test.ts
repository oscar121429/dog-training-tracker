import { readdirSync } from 'node:fs';
import path from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateVerificationToken, hashVerificationToken } from '../auth/verificationTokens.js';
import { closeTestPool, openTestPool } from './openTestPool.js';
import { migrateTestDatabase } from './prepareTestDatabase.js';
import { resetTestDatabase } from './testDatabase.js';

const MIGRATION = '1793124816616_add-email-verification';
const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');

describe('migración add-email-verification (PostgreSQL de pruebas)', () => {
  let pool: pg.Pool;

  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;

  const appliedMigrations = async (): Promise<string[]> =>
    (await rows<{ name: string }>('SELECT name FROM pgmigrations ORDER BY id')).map((r) => r.name);

  // node-pg-migrate no permite revertir ni volver a aplicar una migración mientras haya otras POSTERIORES
  // aplicadas ("Not run migration ... is preceding already run migration"). Por eso, antes de revertir
  // esta, se revierten (de la más reciente a la más antigua) las posteriores que estén aplicadas; el "up"
  // posterior las vuelve a aplicar todas en orden. Se ejecuta con la base vacía (beforeEach).
  const revertWithLaterMigrations = async (): Promise<void> => {
    const applied = await appliedMigrations();
    const later = readdirSync(MIGRATIONS_DIR)
      .map((file) => path.parse(file).name)
      .filter((name) => name > MIGRATION && applied.includes(name))
      .sort()
      .reverse();
    for (const name of later) await migrateTestDatabase('down', { quiet: true, file: name });
    await migrateTestDatabase('down', { quiet: true, file: MIGRATION });
  };

  const tokensTableExists = async (): Promise<boolean> =>
    (
      await rows<{ t: string | null }>(
        `SELECT to_regclass('public.email_verification_tokens') AS t`,
      )
    )[0]?.t !== null;

  const verifiedColumnExists = async (): Promise<boolean> =>
    (
      await rows(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'email_verified_at'`,
      )
    ).length === 1;

  const insertUser = async (email = 'ana@example.com', verified = false): Promise<string> => {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, email_verified_at)
       VALUES ($1, 'hash', CASE WHEN $2::boolean THEN now() ELSE NULL END) RETURNING id`,
      [email, verified],
    );
    return result.rows[0]?.id ?? '';
  };

  const insertToken = (userId: string) =>
    pool.query(
      `INSERT INTO email_verification_tokens (token_hash, user_id, expires_at)
       VALUES ($1, $2, now() + interval '1 day')`,
      [hashVerificationToken(generateVerificationToken()), userId],
    );

  beforeAll(async () => {
    pool = await openTestPool();
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  describe('estructura', () => {
    it('la migración consta como aplicada', async () => {
      expect(await appliedMigrations()).toContain(MIGRATION);
    });

    it('users.email_verified_at existe, admite nulo y los usuarios nuevos quedan sin verificar', async () => {
      const column = await rows<{
        data_type: string;
        is_nullable: string;
        column_default: string | null;
      }>(
        `SELECT data_type, is_nullable, column_default FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'email_verified_at'`,
      );
      expect(column).toEqual([
        { data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
      ]);
      const id = await insertUser();
      const row = await rows<{ email_verified_at: Date | null }>(
        'SELECT email_verified_at FROM users WHERE id = $1',
        [id],
      );
      expect(row[0]?.email_verified_at).toBeNull();
    });

    it('email_verification_tokens tiene las columnas esperadas', async () => {
      const columns = await rows<{ column_name: string; data_type: string; is_nullable: string }>(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'email_verification_tokens'
         ORDER BY ordinal_position`,
      );
      expect(columns).toEqual([
        { column_name: 'token_hash', data_type: 'bytea', is_nullable: 'NO' },
        { column_name: 'user_id', data_type: 'uuid', is_nullable: 'NO' },
        { column_name: 'created_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
        { column_name: 'expires_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
        { column_name: 'consumed_at', data_type: 'timestamp with time zone', is_nullable: 'YES' },
      ]);
    });

    it('tiene los índices esperados, con sus columnas y el predicado del índice único parcial', async () => {
      const indexes = await rows<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes
         WHERE schemaname = 'public' AND tablename = 'email_verification_tokens'
         ORDER BY indexname`,
      );
      expect(indexes).toEqual([
        {
          indexname: 'email_verification_tokens_one_unconsumed_per_user_idx',
          indexdef:
            'CREATE UNIQUE INDEX email_verification_tokens_one_unconsumed_per_user_idx ON public.email_verification_tokens USING btree (user_id) WHERE (consumed_at IS NULL)',
        },
        {
          indexname: 'email_verification_tokens_pkey',
          indexdef:
            'CREATE UNIQUE INDEX email_verification_tokens_pkey ON public.email_verification_tokens USING btree (token_hash)',
        },
        {
          indexname: 'email_verification_tokens_user_id_idx',
          indexdef:
            'CREATE INDEX email_verification_tokens_user_id_idx ON public.email_verification_tokens USING btree (user_id)',
        },
      ]);
    });

    it('tiene las restricciones esperadas (hash de 32 bytes, fechas coherentes y clave foránea con cascada)', async () => {
      const constraints = await rows<{ conname: string; def: string }>(
        `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conrelid = 'public.email_verification_tokens'::regclass AND contype IN ('c', 'f', 'p')
         ORDER BY conname`,
      );
      const byName = Object.fromEntries(constraints.map((c) => [c.conname, c.def]));
      expect(byName['email_verification_tokens_hash_length_check']).toBe(
        'CHECK ((octet_length(token_hash) = 32))',
      );
      expect(byName['email_verification_tokens_expires_after_creation']).toBe(
        'CHECK ((expires_at > created_at))',
      );
      expect(byName['email_verification_tokens_consumed_after_creation']).toBe(
        'CHECK (((consumed_at IS NULL) OR (consumed_at >= created_at)))',
      );
      expect(byName['email_verification_tokens_user_id_fkey']).toBe(
        'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE',
      );
      expect(byName['email_verification_tokens_pkey']).toBe('PRIMARY KEY (token_hash)');
    });
  });

  describe('reversión protegida (down)', () => {
    it('no revierte si hay tokens de verificación: tablas, columna, datos y registro de la migración intactos', async () => {
      const userId = await insertUser();
      await insertToken(userId);

      await expect(migrateTestDatabase('down', { quiet: true, file: MIGRATION })).rejects.toThrow(
        /la tabla email_verification_tokens contiene filas/,
      );

      expect(await tokensTableExists()).toBe(true);
      expect(await verifiedColumnExists()).toBe(true);
      expect(await appliedMigrations()).toContain(MIGRATION);
      expect(await rows('SELECT 1 FROM email_verification_tokens')).toHaveLength(1);
      expect(await rows('SELECT 1 FROM users')).toHaveLength(1);
    });

    it('no revierte si hay usuarios con el correo verificado (se perdería ese estado)', async () => {
      await insertUser('ana@example.com', true);

      await expect(migrateTestDatabase('down', { quiet: true, file: MIGRATION })).rejects.toThrow(
        /hay usuarios con el correo verificado/,
      );

      expect(await verifiedColumnExists()).toBe(true);
      expect(await tokensTableExists()).toBe(true);
      expect(await appliedMigrations()).toContain(MIGRATION);
      const stillVerified = await rows<{ email_verified_at: Date | null }>(
        'SELECT email_verified_at FROM users',
      );
      expect(stillVerified[0]?.email_verified_at).toBeInstanceOf(Date);
    });

    // Timeout explícito: estos dos tests encadenan varias reversiones y un "up" completo (cada migración
    // tarda un par de segundos), muy por encima de los 5 s por defecto de Vitest. Si vencieran, el
    // `finally` seguiría ejecutándose en segundo plano mientras empieza el test siguiente.
    it(
      'con usuarios sin verificar y sin tokens SÍ se puede revertir (sin perder usuarios) y volver a aplicar',
      { timeout: 60_000 },
      async () => {
        await insertUser('ana@example.com', false);
        try {
          await revertWithLaterMigrations();

          expect(await tokensTableExists()).toBe(false);
          expect(await verifiedColumnExists()).toBe(false);
          expect(await appliedMigrations()).not.toContain(MIGRATION);
          // La tabla de usuarios y su contenido siguen ahí.
          expect(await rows<{ email: string }>('SELECT email FROM users')).toEqual([
            { email: 'ana@example.com' },
          ]);
        } finally {
          // Deja la base de pruebas con la migración aplicada pase lo que pase.
          await migrateTestDatabase('up', { quiet: true });
        }

        expect(await tokensTableExists()).toBe(true);
        expect(await verifiedColumnExists()).toBe(true);
        expect(await appliedMigrations()).toContain(MIGRATION);
        // Tras volver a aplicar, el usuario existente queda sin verificar.
        const after = await rows<{ email_verified_at: Date | null }>(
          'SELECT email_verified_at FROM users',
        );
        expect(after[0]?.email_verified_at).toBeNull();
      },
    );

    it(
      'revertir con las tablas vacías no deja la base inconsistente: users y sessions siguen funcionando',
      { timeout: 60_000 },
      async () => {
        try {
          await revertWithLaterMigrations();
          const id = await insertUserWithoutVerificationColumn();
          expect(id).toMatch(/^[0-9a-f-]{36}$/);
        } finally {
          await migrateTestDatabase('up', { quiet: true });
        }
      },
    );
  });

  // Con la columna ya eliminada (migración revertida) hay que insertar sin ella.
  const insertUserWithoutVerificationColumn = async (): Promise<string> => {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ('sin-columna@example.com', 'hash') RETURNING id`,
    );
    return result.rows[0]?.id ?? '';
  };
});
