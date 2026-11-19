import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createPurgeExpiredState } from './purgeExpiredState.js';

type QueryFn = (sql: string, values?: unknown[]) => Promise<{ rowCount: number | null }>;

const fakePool = (impl: QueryFn) => {
  const query = vi.fn(impl);
  return { pool: { query } as unknown as pg.Pool, query };
};

const statements = (query: { mock: { calls: unknown[][] } }): string[] =>
  query.mock.calls.map((call) => String(call[0]));

describe('createPurgeExpiredState', () => {
  it('borra sesiones y contadores de límites caducados y devuelve el recuento de sesiones', async () => {
    const { pool, query } = fakePool(async (sql) => ({
      rowCount: sql.includes('FROM sessions') ? 7 : 3,
    }));

    const count = await createPurgeExpiredState(pool)();

    expect(count).toBe(7);
    const sql = statements(query);
    expect(sql).toHaveLength(2);
    expect(sql.some((s) => /DELETE FROM sessions/.test(s))).toBe(true);
    expect(sql.some((s) => /DELETE FROM rate_limits WHERE reset_at <= now\(\)/.test(s))).toBe(true);
  });

  it('solo borra filas caducadas (nunca TRUNCATE ni DELETE sin condición)', async () => {
    const { pool, query } = fakePool(async () => ({ rowCount: 0 }));

    await createPurgeExpiredState(pool)();

    for (const s of statements(query)) {
      expect(s).toMatch(/WHERE/);
      expect(s).not.toMatch(/TRUNCATE|DROP/i);
    }
  });

  it('si falla la limpieza de sesiones, intenta igualmente la de límites y lanza el error', async () => {
    const failure = new Error('sesiones caídas');
    const { pool, query } = fakePool(async (sql) => {
      if (sql.includes('FROM sessions')) throw failure;
      return { rowCount: 1 };
    });

    await expect(createPurgeExpiredState(pool)()).rejects.toBe(failure);
    expect(statements(query).some((s) => s.includes('rate_limits'))).toBe(true);
  });

  it('si falla la de límites, ya habrá limpiado las sesiones y lanza el error', async () => {
    const failure = new Error('límites caídos');
    const { pool, query } = fakePool(async (sql) => {
      if (sql.includes('rate_limits')) throw failure;
      return { rowCount: 4 };
    });

    await expect(createPurgeExpiredState(pool)()).rejects.toBe(failure);
    expect(statements(query).some((s) => s.includes('FROM sessions'))).toBe(true);
  });

  it('un recuento nulo cuenta como 0', async () => {
    const { pool } = fakePool(async () => ({ rowCount: null }));

    expect(await createPurgeExpiredState(pool)()).toBe(0);
  });
});
