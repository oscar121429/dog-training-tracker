import { describe, expect, it, vi } from 'vitest';
import {
  DISPOSABLE_TEST_DB_MARKER,
  UnsafeProductionDatabaseError,
  type QueryableClient,
} from '../config/productionDatabase.js';
import { parseMigrationArgs, runProductionMigration } from './productionMigration.js';

// Migración de bases «_staging»: mismas garantías que producción. Ninguna prueba abre un socket ni usa una
// base de datos: `connect` y `migrate` son simulados y dejan constancia de si se invocaron.

const SECRET = 's3cr3t-pw';
const CONNECTED = 'CONEXIÓN INTENTADA';
const STAGING_URL = `postgresql://appuser:${SECRET}@ep-stag-123456.eu-central-1.aws.neon.tech/dogapp_staging?sslmode=verify-full`;
const PROD_URL = `postgresql://appuser:${SECRET}@ep-prod-654321.eu-central-1.aws.neon.tech/dogapp_prod?sslmode=verify-full`;
const STAGING_ARGS = ['--confirm', 'dogapp_staging'];
const PROD_ARGS = ['--confirm', 'dogapp_prod'];

const makeDeps = (
  env: { DATABASE_URL?: string; TEST_DATABASE_URL?: string },
  options: { argv?: string[]; row?: Record<string, unknown>; connectFails?: boolean } = {},
) => {
  const calls: string[] = [];
  const logs: string[] = [];
  const connect = vi.fn(
    async (_url: string): Promise<QueryableClient & { end(): Promise<void> }> => {
      calls.push('connect');
      if (options.connectFails) throw new Error(CONNECTED);
      return {
        query: vi.fn(async (_sql: string) => {
          calls.push('query');
          return { rows: [options.row ?? { name: 'dogapp_staging', comment: null }] };
        }),
        end: vi.fn(async () => {
          calls.push('end');
        }),
      };
    },
  );
  const migrate = vi.fn(async (_url: string) => {
    calls.push('migrate');
    return ['1700000000000_enable-citext'];
  });
  const deps = {
    env,
    argv: options.argv ?? STAGING_ARGS,
    connect,
    migrate,
    log: (message: string) => logs.push(message),
  };
  return { deps, calls, logs, connect, migrate };
};

describe('runProductionMigration: bases «_staging»', () => {
  it('migra una base «_staging» con la confirmación exacta, tras comprobar la base conectada', async () => {
    const { deps, calls, migrate, logs } = makeDeps({ DATABASE_URL: STAGING_URL });

    const result = await runProductionMigration(deps);

    expect(result).toMatchObject({ database: 'dogapp_staging' });
    expect(calls).toEqual(['connect', 'query', 'end', 'migrate']);
    expect(migrate).toHaveBeenCalledTimes(1);
    const output = logs.join('\n');
    expect(output).toContain('dogapp_staging');
    expect(output).not.toContain(SECRET);
    expect(output).not.toContain('ep-stag');
  });

  it('producción sigue migrándose igual (con su confirmación)', async () => {
    const { deps, calls } = makeDeps(
      { DATABASE_URL: PROD_URL },
      { argv: PROD_ARGS, row: { name: 'dogapp_prod', comment: null } },
    );

    await expect(runProductionMigration(deps)).resolves.toMatchObject({ database: 'dogapp_prod' });
    expect(calls).toEqual(['connect', 'query', 'end', 'migrate']);
  });

  it('exige la confirmación EXACTA: confirmar «dogapp_prod» contra una URL de staging no migra nada', async () => {
    const { deps, connect, migrate } = makeDeps({ DATABASE_URL: STAGING_URL }, { argv: PROD_ARGS });

    const error = await runProductionMigration(deps).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafeProductionDatabaseError);
    expect((error as Error).message).toMatch(/--confirm/);
    // El mensaje nunca repite lo escrito en --confirm.
    expect((error as Error).message).not.toContain('dogapp_prod');
    expect(connect).not.toHaveBeenCalled();
    expect(migrate).not.toHaveBeenCalled();
  });

  it('confirmar «dogapp_staging» contra una URL de producción tampoco migra nada', async () => {
    const { deps, connect, migrate } = makeDeps({ DATABASE_URL: PROD_URL }, { argv: STAGING_ARGS });

    await expect(runProductionMigration(deps)).rejects.toBeInstanceOf(
      UnsafeProductionDatabaseError,
    );

    expect(connect).not.toHaveBeenCalled();
    expect(migrate).not.toHaveBeenCalled();
  });

  it('rechaza el endpoint «-pooler» de staging antes de conectar', async () => {
    const { deps, connect, migrate, calls } = makeDeps(
      { DATABASE_URL: STAGING_URL.replace('ep-stag-123456', 'ep-stag-123456-pooler') },
      { connectFails: true },
    );

    const error = await runProductionMigration(deps).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafeProductionDatabaseError);
    expect((error as Error).message).toMatch(/-pooler/);
    expect((error as Error).message).not.toContain(CONNECTED);
    expect(connect).not.toHaveBeenCalled();
    expect(migrate).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it.each([
    ['dogapp_stage', 'ep-stag-123456.eu-central-1.aws.neon.tech/dogapp_stage'],
    ['dogapp_dev_staging', 'ep-stag-123456.eu-central-1.aws.neon.tech/dogapp_dev_staging'],
    ['dogapp_test_staging', 'ep-stag-123456.eu-central-1.aws.neon.tech/dogapp_test_staging'],
    ['dogapp_staging', 'localhost:5432/dogapp_staging'],
    ['dogapp_staging', '127.0.0.1/dogapp_staging'],
  ])('rechaza el destino no permitido (%s en %s) sin conectar', async (name, target) => {
    const { deps, connect, migrate } = makeDeps(
      { DATABASE_URL: `postgresql://appuser:${SECRET}@${target}` },
      { argv: ['--confirm', name], connectFails: true },
    );

    const error = await runProductionMigration(deps).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafeProductionDatabaseError);
    expect((error as Error).message).not.toContain(CONNECTED);
    expect((error as Error).message).not.toContain(SECRET);
    expect(connect).not.toHaveBeenCalled();
    expect(migrate).not.toHaveBeenCalled();
  });

  it('rechaza una base de staging que es la misma que TEST_DATABASE_URL', async () => {
    const { deps, connect, migrate } = makeDeps({
      DATABASE_URL: STAGING_URL,
      TEST_DATABASE_URL: STAGING_URL,
    });

    await expect(runProductionMigration(deps)).rejects.toThrow(/TEST_DATABASE_URL/);

    expect(connect).not.toHaveBeenCalled();
    expect(migrate).not.toHaveBeenCalled();
  });

  it('si la base REAL es producción aunque la URL diga staging, se cierra y NO se migra', async () => {
    const { deps, calls, migrate } = makeDeps(
      { DATABASE_URL: STAGING_URL },
      { row: { name: 'dogapp_prod', comment: null } },
    );

    await expect(runProductionMigration(deps)).rejects.toThrow(/no es la base indicada/);

    expect(calls).toEqual(['connect', 'query', 'end']);
    expect(migrate).not.toHaveBeenCalled();
  });

  it('una base «_staging» marcada como desechable de pruebas no se migra', async () => {
    const { deps, calls, migrate } = makeDeps(
      { DATABASE_URL: STAGING_URL },
      { row: { name: 'dogapp_staging', comment: DISPOSABLE_TEST_DB_MARKER } },
    );

    await expect(runProductionMigration(deps)).rejects.toBeInstanceOf(
      UnsafeProductionDatabaseError,
    );

    expect(calls).toEqual(['connect', 'query', 'end']);
    expect(migrate).not.toHaveBeenCalled();
  });

  it('sigue siendo solo «up»: «down» no se admite tampoco en staging', async () => {
    const { deps, connect, migrate } = makeDeps(
      { DATABASE_URL: STAGING_URL },
      { argv: ['down', ...STAGING_ARGS], connectFails: true },
    );

    await expect(runProductionMigration(deps)).rejects.toBeInstanceOf(
      UnsafeProductionDatabaseError,
    );

    expect(connect).not.toHaveBeenCalled();
    expect(migrate).not.toHaveBeenCalled();
  });

  it('el mensaje de falta de --confirm da los dos nombres de ejemplo', () => {
    expect(() => parseMigrationArgs([])).toThrow(/dogapp_prod o --confirm dogapp_staging/);
  });
});
