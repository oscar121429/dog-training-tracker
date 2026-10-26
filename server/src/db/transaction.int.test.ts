import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { withTransaction } from './transaction.js';

describe('withTransaction y openTestPool (PostgreSQL de pruebas)', () => {
  let pool: pg.Pool;

  const countUsers = async (): Promise<number> => {
    const result = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
    return result.rows[0]?.n ?? 0;
  };

  const insertUser = (client: pg.PoolClient, email: string) =>
    client.query('INSERT INTO users (email, password_hash) VALUES ($1, $2)', [email, 'hash']);

  beforeAll(async () => {
    pool = await openTestPool();
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  it('openTestPool devuelve un pool conectado a una base cuyo nombre termina en _test', async () => {
    const result = await pool.query<{ name: string }>('SELECT current_database() AS name');
    expect(result.rows[0]?.name).toMatch(/_test$/);
  });

  it('confirma los cambios si la función termina bien', async () => {
    const value = await withTransaction(pool, async (client) => {
      await insertUser(client, 'commit@example.com');
      return 42;
    });
    expect(value).toBe(42);
    expect(await countUsers()).toBe(1);
  });

  it('deshace todos los cambios y relanza el error si la función falla', async () => {
    const failure = new Error('fallo a propósito');
    await expect(
      withTransaction(pool, async (client) => {
        await insertUser(client, 'uno@example.com');
        await insertUser(client, 'dos@example.com');
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(await countUsers()).toBe(0);
  });

  it('deshace la transacción si una consulta falla por una restricción', async () => {
    await expect(
      withTransaction(pool, async (client) => {
        await insertUser(client, 'valido@example.com');
        await insertUser(client, 'a'); // viola users_email_length_check
      }),
    ).rejects.toMatchObject({ code: '23514' });
    expect(await countUsers()).toBe(0);
  });

  it('no deja los cambios visibles para otras conexiones antes del COMMIT', async () => {
    await withTransaction(pool, async (client) => {
      await insertUser(client, 'pendiente@example.com');
      expect(await countUsers()).toBe(0);
    });
    expect(await countUsers()).toBe(1);
  });

  it('devuelve siempre la conexión al pool, también tras un error', async () => {
    for (let i = 0; i < 25; i += 1) {
      await withTransaction(pool, async (client) => {
        await client.query('SELECT 1');
      });
      await expect(
        withTransaction(pool, async () => {
          throw new Error('fallo');
        }),
      ).rejects.toThrow('fallo');
    }
    // Con max = 10 conexiones, si alguna se perdiera el bucle se quedaría esperando.
    expect(pool.waitingCount).toBe(0);
    expect(pool.idleCount).toBe(pool.totalCount);
  });
});
