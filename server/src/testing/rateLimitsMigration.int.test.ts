import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withMigrationReverted } from './migrationOrder.js';
import { closeTestPool, openTestPool } from './openTestPool.js';

// La migración que estas pruebas revierten y vuelven a aplicar (solo en la base de pruebas, a través de
// migrateTestDatabase y sus guardas).
const MIGRATION = '1793900000000_create-rate-limits';

describe('migración create-rate-limits (dogapp_test)', () => {
  let pool: pg.Pool;

  const tableExists = async (): Promise<boolean> =>
    (await pool.query<{ t: string | null }>("SELECT to_regclass('public.rate_limits') AS t"))
      .rows[0]?.t !== null;

  beforeAll(async () => {
    pool = await openTestPool();
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  it('crea la tabla con las columnas, la clave primaria y el índice esperados', async () => {
    const columns = await pool.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT column_name, data_type, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'rate_limits' ORDER BY ordinal_position`,
    );
    expect(columns.rows).toEqual([
      { column_name: 'key_hash', data_type: 'bytea', is_nullable: 'NO' },
      { column_name: 'hits', data_type: 'integer', is_nullable: 'NO' },
      { column_name: 'reset_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
    ]);

    const pk = await pool.query<{ column_name: string }>(
      `SELECT a.attname AS column_name FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
       WHERE i.indrelid = 'public.rate_limits'::regclass AND i.indisprimary`,
    );
    expect(pk.rows.map((row) => row.column_name)).toEqual(['key_hash']);

    const indexes = await pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'rate_limits'
       ORDER BY indexname`,
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual([
      'rate_limits_pkey',
      'rate_limits_reset_at_idx',
    ]);
  });

  it('se puede revertir y volver a aplicar sin afectar a otras tablas', async () => {
    const before = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'",
    );

    await withMigrationReverted(pool, MIGRATION, async () => {
      expect(await tableExists()).toBe(false);
      const during = await pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'",
      );
      expect(during.rows[0]?.n).toBe((before.rows[0]?.n ?? 0) - 1);
    });

    expect(await tableExists()).toBe(true);
    const after = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'",
    );
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
  });
});
