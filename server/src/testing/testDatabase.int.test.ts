import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readTestEnv } from './loadTestEnv.js';
import {
  assertConnectedToTestDatabase,
  assertSafeTestDatabaseUrl,
  resetTestDatabase,
} from './testDatabase.js';

describe('base de datos de pruebas', () => {
  let pool: pg.Pool;

  beforeAll(() => {
    const { testUrl, developmentUrl } = readTestEnv();
    pool = new pg.Pool({
      connectionString: assertSafeTestDatabaseUrl(testUrl, { developmentUrl }),
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('está conectada a una base cuyo nombre termina en _test', async () => {
    await expect(assertConnectedToTestDatabase(pool)).resolves.toBeUndefined();
  });

  it('resetTestDatabase vacía las tablas de aplicación y conserva pgmigrations', async () => {
    await pool.query('CREATE TABLE IF NOT EXISTS _reset_probe (id int)');
    await pool.query('INSERT INTO _reset_probe VALUES (1)');
    try {
      await resetTestDatabase(pool);
      const probe = await pool.query('SELECT count(*)::int AS n FROM _reset_probe');
      const migrations = await pool.query('SELECT count(*)::int AS n FROM pgmigrations');
      expect(probe.rows[0].n).toBe(0);
      expect(migrations.rows[0].n).toBeGreaterThan(0);
    } finally {
      await pool.query('DROP TABLE IF EXISTS _reset_probe');
    }
  });
});
