import { describe, expect, it, vi } from 'vitest';
import {
  DISPOSABLE_TEST_DB_MARKER,
  UnsafeProductionDatabaseError,
  assertConnectedToProductionDatabase,
  assertSafeProductionDatabaseUrl,
  isProductionDatabaseName,
  type QueryableClient,
} from './productionDatabase.js';

// Bases «_staging»: la guarda de migraciones admite «_prod» y «_staging» y nada más. Ninguna prueba conecta
// con una base de datos: todo son URL de ejemplo y clientes simulados.

const SECRET = 's3cr3t-pw';
const USER = 'appuser';
const NEON_STAGING = `postgresql://${USER}:${SECRET}@ep-stag-123456.eu-central-1.aws.neon.tech/dogapp_staging?sslmode=verify-full`;
const NEON_PROD = `postgresql://${USER}:${SECRET}@ep-prod-654321.eu-central-1.aws.neon.tech/dogapp_prod?sslmode=verify-full`;

const reject = (
  url: string | undefined,
  testDatabaseUrl?: string,
): UnsafeProductionDatabaseError => {
  try {
    assertSafeProductionDatabaseUrl(url, { testDatabaseUrl });
  } catch (error) {
    expect(error).toBeInstanceOf(UnsafeProductionDatabaseError);
    const message = (error as Error).message;
    // Nunca credenciales ni el host en el mensaje.
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain(USER);
    expect(message).not.toContain('ep-stag');
    expect(message).not.toContain('neon.tech');
    return error as UnsafeProductionDatabaseError;
  }
  throw new Error(`Se esperaba un rechazo para: ${String(url).replace(SECRET, '***')}`);
};

describe('assertSafeProductionDatabaseUrl: bases «_staging»', () => {
  it.each([
    ['nombre típico', NEON_STAGING],
    [
      'otro nombre permitido',
      `postgresql://${USER}:${SECRET}@db.example.com/evolucion_canina_staging`,
    ],
    ['con puerto', NEON_STAGING.replace('/dogapp_staging', ':5433/dogapp_staging')],
    ['esquema postgres://', NEON_STAGING.replace('postgresql://', 'postgres://')],
  ])('acepta %s', (_label, url) => {
    const target = assertSafeProductionDatabaseUrl(url);
    expect(target.database).toMatch(/_staging$/);
    expect(target.host).not.toBe('');
  });

  it('devuelve host, puerto y nombre, sin credenciales', () => {
    expect(assertSafeProductionDatabaseUrl(NEON_STAGING)).toEqual({
      host: 'ep-stag-123456.eu-central-1.aws.neon.tech',
      port: '5432',
      database: 'dogapp_staging',
    });
  });

  it('producción sigue aceptándose igual', () => {
    expect(assertSafeProductionDatabaseUrl(NEON_PROD).database).toBe('dogapp_prod');
  });

  it.each([
    'staging',
    '_staging',
    '1dogapp_staging',
    'DOGAPP_STAGING',
    'Dogapp_Staging',
    'dogapp-staging',
    'dogapp_staging_old',
    'dogapp_stagingx',
    'dogapp_staging_test',
    'dogapp_dev_staging',
    'dogapp_test_staging',
    'dogapp_testing_staging',
    'dogapp_development_staging',
    'dev_staging',
    'test_staging',
    'dogapp_stage',
    'dogapp_preprod',
  ])('rechaza el nombre %s', (name) => {
    const error = reject(`postgresql://${USER}:${SECRET}@dpg-abc123-a/${name}`);
    expect(error.message).toMatch(/lista permitida/);
  });

  it('el mensaje de rechazo de nombre indica los dos sufijos admitidos', () => {
    const error = reject(`postgresql://${USER}:${SECRET}@dpg-abc123-a/dogapp_dev`);
    expect(error.message).toContain('«_prod» o «_staging»');
  });

  it('rechaza localhost aunque la base se llame «_staging»', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]', '%6cocalhost']) {
      const error = reject(`postgresql://${USER}:${SECRET}@${host}:5432/dogapp_staging`);
      expect(error.message).toMatch(/máquina local/);
    }
    reject('postgresql:///dogapp_staging');
  });

  it('mantiene el rechazo del endpoint «-pooler» también para staging', () => {
    const error = reject(NEON_STAGING.replace('ep-stag-123456', 'ep-stag-123456-pooler'));
    expect(error.message).toMatch(/-pooler/);
    expect(error.message).toMatch(/DIRECTO/);
  });

  it('mantiene el rechazo de los parámetros que podrían cambiar el destino real', () => {
    reject(`${NEON_STAGING}&host=otro.example.com`);
    reject(`${NEON_STAGING}&dbname=dogapp_prod`);
    reject(
      `postgresql://${USER}:${SECRET}@ep-stag-123456.eu-central-1.aws.neon.tech/dogapp_staging%00`,
    );
  });

  it('rechaza la misma base que TEST_DATABASE_URL, sin repetir credenciales ni hosts', () => {
    const error = reject(NEON_STAGING, NEON_STAGING);
    expect(error.message).toMatch(/TEST_DATABASE_URL/);
    expect(error.message).toContain('ni staging');
  });

  it('una TEST_DATABASE_URL de otra base no impide migrar staging', () => {
    expect(
      assertSafeProductionDatabaseUrl(NEON_STAGING, {
        testDatabaseUrl: 'postgresql://u:p@localhost:5432/dogapp_test',
      }).database,
    ).toBe('dogapp_staging');
  });

  it('isProductionDatabaseName admite «_prod» y «_staging» y nada más', () => {
    for (const name of ['dogapp_staging', 'evolucion_canina_staging', 'dogapp_prod']) {
      expect(isProductionDatabaseName(name)).toBe(true);
    }
    for (const name of [
      'dogapp_stage',
      'dogapp_dev',
      'dogapp_test',
      'dogapp_preprod',
      'dogapp',
      '',
    ]) {
      expect(isProductionDatabaseName(name)).toBe(false);
    }
  });
});

describe('assertConnectedToProductionDatabase: bases «_staging»', () => {
  const STAGING = {
    host: 'ep-stag-123456.eu-central-1.aws.neon.tech',
    port: '5432',
    database: 'dogapp_staging',
  };
  const PROD = {
    host: 'ep-prod-654321.eu-central-1.aws.neon.tech',
    port: '5432',
    database: 'dogapp_prod',
  };

  const fakeClient = (row: Record<string, unknown>) => {
    const query = vi.fn(async (_sql: string) => ({ rows: [row] }));
    return { client: { query } satisfies QueryableClient, query };
  };

  it('acepta la base de staging esperada', async () => {
    const { client } = fakeClient({ name: 'dogapp_staging', comment: null });
    await expect(assertConnectedToProductionDatabase(client, STAGING)).resolves.toBeUndefined();
  });

  it('rechaza si la URL decía staging pero la base REAL es producción (y viceversa)', async () => {
    const real = fakeClient({ name: 'dogapp_prod', comment: null });
    await expect(assertConnectedToProductionDatabase(real.client, STAGING)).rejects.toThrow(
      /no es la base indicada/,
    );
    const other = fakeClient({ name: 'dogapp_staging', comment: null });
    await expect(assertConnectedToProductionDatabase(other.client, PROD)).rejects.toThrow(
      /no es la base indicada/,
    );
  });

  it.each(['dogapp_dev', 'dogapp_test', 'dogapp_dev_staging', 'dogapp_stage', ''])(
    'rechaza si la base conectada se llama %j',
    async (name) => {
      const { client } = fakeClient({ name, comment: null });
      await expect(assertConnectedToProductionDatabase(client, STAGING)).rejects.toBeInstanceOf(
        UnsafeProductionDatabaseError,
      );
    },
  );

  it('rechaza una base «_staging» con la marca de base de pruebas desechable', async () => {
    const { client } = fakeClient({ name: 'dogapp_staging', comment: DISPOSABLE_TEST_DB_MARKER });
    const error = await assertConnectedToProductionDatabase(client, STAGING).catch(
      (e: unknown) => e as Error,
    );
    expect(error).toBeInstanceOf(UnsafeProductionDatabaseError);
    expect((error as Error).message).toContain('ni staging');
  });
});
