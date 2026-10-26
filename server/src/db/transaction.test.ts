import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { withTransaction } from './transaction.js';

const createFakePool = (options: { failOn?: string } = {}) => {
  const calls: string[] = [];
  const release = vi.fn();
  const client = {
    query: vi.fn(async (text: string) => {
      calls.push(text);
      if (text === options.failOn) throw new Error(`fallo simulado en ${text}`);
      return { rows: [], rowCount: 0 };
    }),
    release,
  };
  const pool = { connect: vi.fn(async () => client) };
  return { pool: pool as unknown as pg.Pool, client, calls, release };
};

describe('withTransaction (conexión simulada)', () => {
  it('hace BEGIN, ejecuta la función con el cliente y confirma con COMMIT', async () => {
    const { pool, client, calls, release } = createFakePool();
    const result = await withTransaction(pool, async (received) => {
      expect(received).toBe(client);
      await received.query('SELECT 1');
      return 'resultado';
    });
    expect(result).toBe('resultado');
    expect(calls).toEqual(['BEGIN', 'SELECT 1', 'COMMIT']);
    expect(release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('hace ROLLBACK, relanza el mismo error y libera la conexión si la función falla', async () => {
    const { pool, calls, release } = createFakePool();
    const original = new Error('fallo de la función');
    await expect(
      withTransaction(pool, async () => {
        throw original;
      }),
    ).rejects.toBe(original);
    expect(calls).toEqual(['BEGIN', 'ROLLBACK']);
    expect(release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('hace ROLLBACK si falla el COMMIT', async () => {
    const { pool, calls, release } = createFakePool({ failOn: 'COMMIT' });
    await expect(withTransaction(pool, async () => 1)).rejects.toThrow('fallo simulado en COMMIT');
    expect(calls).toEqual(['BEGIN', 'COMMIT', 'ROLLBACK']);
    expect(release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('descarta la conexión si el ROLLBACK también falla, y relanza el error original', async () => {
    const { pool, release } = createFakePool({ failOn: 'ROLLBACK' });
    const original = new Error('fallo de la función');
    await expect(
      withTransaction(pool, async () => {
        throw original;
      }),
    ).rejects.toBe(original);
    expect(release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('no ejecuta la función si BEGIN falla, y libera la conexión', async () => {
    const { pool, release } = createFakePool({ failOn: 'BEGIN' });
    const fn = vi.fn(async () => 1);
    await expect(withTransaction(pool, fn)).rejects.toThrow('fallo simulado en BEGIN');
    expect(fn).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
  });
});
