import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import {
  assertConnectedToTestDatabase,
  assertSafeTestDatabaseUrl,
  isTestDatabaseName,
  resetTestDatabase,
  resolveDevelopmentUrl,
  TEST_DATABASE_MARKER,
  UnsafeTestDatabaseError,
} from './testDatabase.js';

const dev = 'postgresql://user:secret-pass@localhost:5432/dogapp_dev';

describe('assertSafeTestDatabaseUrl', () => {
  it('acepta una base cuyo nombre termina en _test', () => {
    const url = 'postgresql://user:secret-pass@localhost:5432/dogapp_test';
    expect(assertSafeTestDatabaseUrl(url, { developmentUrl: dev })).toBe(url);
  });

  it('rechaza la base de desarrollo', () => {
    expect(() => assertSafeTestDatabaseUrl(dev, { developmentUrl: dev })).toThrow(
      UnsafeTestDatabaseError,
    );
  });

  it('rechaza nombres que no terminan en _test', () => {
    for (const name of ['dogapp', 'dogapp_dev', 'dogapp_testing', 'test_dogapp', 'postgres']) {
      const url = `postgresql://user:pw@localhost:5432/${name}`;
      expect(() => assertSafeTestDatabaseUrl(url)).toThrow(UnsafeTestDatabaseError);
    }
  });

  it('rechaza la misma base que DATABASE_URL aunque se llame *_test', () => {
    const same = 'postgresql://user:pw@localhost:5432/dogapp_test';
    expect(() => assertSafeTestDatabaseUrl(same, { developmentUrl: same })).toThrow(/misma base/);
  });

  it('rechaza una URL ausente, inválida o que no sea de PostgreSQL', () => {
    expect(() => assertSafeTestDatabaseUrl(undefined)).toThrow(/TEST_DATABASE_URL/);
    expect(() => assertSafeTestDatabaseUrl('no-es-una-url')).toThrow(UnsafeTestDatabaseError);
    expect(() => assertSafeTestDatabaseUrl('mysql://u:p@localhost/x_test')).toThrow(
      UnsafeTestDatabaseError,
    );
  });

  it('rechaza ejecutar con NODE_ENV=production', () => {
    const url = 'postgresql://user:pw@localhost:5432/dogapp_test';
    expect(() => assertSafeTestDatabaseUrl(url, { nodeEnv: 'production' })).toThrow(/production/);
  });

  it('nunca incluye credenciales en los mensajes de error', () => {
    const attempts = [dev, 'postgresql://user:secret-pass@localhost:5432/otra', 'secret-pass'];
    for (const attempt of attempts) {
      try {
        assertSafeTestDatabaseUrl(attempt, { developmentUrl: dev });
      } catch (error) {
        expect((error as Error).message).not.toContain('secret-pass');
      }
    }
  });
});

describe('resolveDevelopmentUrl', () => {
  const testUrl = 'postgresql://user:pw@localhost:5432/dogapp_test';

  it('prefiere la DATABASE_URL de .env', () => {
    expect(resolveDevelopmentUrl({ fileValue: dev, envValue: testUrl, testUrl })).toBe(dev);
  });

  it('sin .env usa la variable de entorno si es distinta de la de pruebas', () => {
    expect(resolveDevelopmentUrl({ fileValue: undefined, envValue: dev, testUrl })).toBe(dev);
  });

  it('sin .env ignora la variable si es la URL de pruebas sobrescrita por Vitest', () => {
    expect(resolveDevelopmentUrl({ fileValue: undefined, envValue: testUrl, testUrl })).toBe(
      undefined,
    );
  });

  it('sin ninguna fuente no hay URL de desarrollo', () => {
    expect(resolveDevelopmentUrl({ fileValue: undefined, envValue: undefined, testUrl })).toBe(
      undefined,
    );
  });

  it('con .env apuntando a la base de pruebas, la guarda sigue rechazándolo', () => {
    const development = resolveDevelopmentUrl({ fileValue: testUrl, envValue: testUrl, testUrl });
    expect(() => assertSafeTestDatabaseUrl(testUrl, { developmentUrl: development })).toThrow(
      /misma base/,
    );
  });

  it('sin .env, una DATABASE_URL de desarrollo distinta se compara con la de pruebas', () => {
    const development = resolveDevelopmentUrl({ fileValue: undefined, envValue: dev, testUrl });
    expect(assertSafeTestDatabaseUrl(testUrl, { developmentUrl: development })).toBe(testUrl);
  });
});

describe('isTestDatabaseName', () => {
  it('solo acepta nombres que terminan en _test', () => {
    expect(isTestDatabaseName('dogapp_test')).toBe(true);
    expect(isTestDatabaseName('dogapp_dev')).toBe(false);
    expect(isTestDatabaseName('test')).toBe(false);
  });
});

// Clientes simulados: estas pruebas NO abren ninguna conexión. La fila que devuelve la consulta es la que
// la base de datos real devolvería para `current_database()` y el comentario de la base.
const fakeClient = (row: { name: string; marker: string | null } | undefined) => {
  const query = vi.fn(async (_text: string, _values?: unknown[]) => ({
    rows: row === undefined ? [] : [row],
  }));
  return { client: { query } as unknown as pg.Pool, query };
};

describe('assertConnectedToTestDatabase', () => {
  it('acepta una base *_test con la marca exacta, leída de la propia base de datos', async () => {
    const { client, query } = fakeClient({ name: 'dogapp_test', marker: TEST_DATABASE_MARKER });
    await expect(assertConnectedToTestDatabase(client)).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(1);
    const text = String(query.mock.calls[0]?.[0]);
    expect(text).toMatch(/current_database\(\)/);
    // El comentario de una base de datos es un objeto compartido (pg_shdescription): obj_description lo
    // devolvería siempre NULL y la guarda rechazaría cualquier base.
    expect(text).toMatch(/\bshobj_description\(d\.oid, 'pg_database'\)/);
    expect(text).not.toMatch(/(?<!sh)obj_description/);
    expect(text).toMatch(/d\.datname = current_database\(\)/);
  });

  it('la marca exacta es dogapp-disposable-test-db', () => {
    expect(TEST_DATABASE_MARKER).toBe('dogapp-disposable-test-db');
  });

  it.each([
    ['sin comentario (null)', null],
    ['comentario vacío', ''],
    ['otro comentario', 'copia de desarrollo'],
    ['la marca con otras mayúsculas', 'Dogapp-Disposable-Test-DB'],
    ['la marca con espacios', ' dogapp-disposable-test-db '],
    ['la marca seguida de más texto', 'dogapp-disposable-test-db-2'],
  ])('rechaza una base *_test con %s', async (_name, marker) => {
    const { client } = fakeClient({ name: 'dogapp_test', marker });
    await expect(assertConnectedToTestDatabase(client)).rejects.toThrow(UnsafeTestDatabaseError);
    await expect(assertConnectedToTestDatabase(client)).rejects.toThrow(
      /no está marcada como base de pruebas desechable/,
    );
  });

  it('el mensaje explica cómo marcarla y solo contiene el nombre de la base', async () => {
    const { client } = fakeClient({ name: 'dogapp_test', marker: null });
    const error = await assertConnectedToTestDatabase(client).catch((e: unknown) => e);
    expect((error as Error).message).toContain(
      "COMMENT ON DATABASE dogapp_test IS 'dogapp-disposable-test-db'",
    );
  });

  it('rechaza una base que no se llama *_test aunque lleve la marca', async () => {
    const { client } = fakeClient({ name: 'dogapp_dev', marker: TEST_DATABASE_MARKER });
    await expect(assertConnectedToTestDatabase(client)).rejects.toThrow(
      /no es una base de pruebas \(debe terminar en "_test"\)/,
    );
  });

  it('rechaza si la consulta no devuelve ninguna fila', async () => {
    const { client } = fakeClient(undefined);
    await expect(assertConnectedToTestDatabase(client)).rejects.toThrow(UnsafeTestDatabaseError);
  });
});

describe('resetTestDatabase', () => {
  // Un pool simulado: `connect()` devuelve un cliente con la misma consulta simulada.
  const fakePool = (row: { name: string; marker: string | null }) => {
    const statements: string[] = [];
    const release = vi.fn();
    const client = {
      query: vi.fn(async (text: string) => {
        statements.push(text);
        if (/current_database\(\)/.test(text)) return { rows: [row] };
        if (/pg_tables/.test(text))
          return { rows: [{ tablename: 'users' }, { tablename: 'pets' }] };
        return { rows: [] };
      }),
      escapeIdentifier: (name: string) => `"${name}"`,
      release,
    };
    const pool = { connect: vi.fn(async () => client) } as unknown as pg.Pool;
    return { pool, statements, release };
  };

  it('con la marca vacía las tablas de aplicación', async () => {
    const { pool, statements } = fakePool({ name: 'dogapp_test', marker: TEST_DATABASE_MARKER });
    await resetTestDatabase(pool);
    expect(
      statements.some((text) =>
        /^TRUNCATE TABLE "users", "pets" RESTART IDENTITY CASCADE/.test(text),
      ),
    ).toBe(true);
  });

  it.each([
    ['sin marca', { name: 'dogapp_test', marker: null }],
    ['con otra marca', { name: 'dogapp_test', marker: 'copia de desarrollo' }],
    ['en una base que no es *_test', { name: 'dogapp_dev', marker: TEST_DATABASE_MARKER }],
  ])('%s: NO trunca nada y libera la conexión', async (_name, row) => {
    const { pool, statements, release } = fakePool(row);
    await expect(resetTestDatabase(pool)).rejects.toThrow(UnsafeTestDatabaseError);
    expect(statements.some((text) => /TRUNCATE/i.test(text))).toBe(false);
    expect(statements.some((text) => /pg_tables/.test(text))).toBe(false);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
