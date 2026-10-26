import { readdirSync } from 'node:fs';
import path from 'node:path';
import { runner } from 'node-pg-migrate';
import pg from 'pg';
import { readTestEnv } from './loadTestEnv.js';
import { assertConnectedToTestDatabase, assertSafeTestDatabaseUrl } from './testDatabase.js';

const migrationsDir = path.resolve(import.meta.dirname, '../../migrations');

// `file` restringe la operación a una migración concreta. Debe ser el nombre (sin extensión) de un
// archivo que exista en server/migrations: un nombre desconocido es un error, no una operación vacía.
const assertKnownMigration = (name: string): string => {
  const known = readdirSync(migrationsDir).map((file) => path.parse(file).name);
  if (!known.includes(name)) {
    throw new Error(`La migración "${name}" no existe en server/migrations`);
  }
  return name;
};

// Valida que el destino es una base de pruebas (URL y base realmente conectada) y aplica o revierte
// migraciones solo en ella. Lo usan el globalSetup de Vitest y el script migrate:*:test.
export const migrateTestDatabase = async (
  direction: 'up' | 'down',
  options: { quiet?: boolean; file?: string } = {},
): Promise<void> => {
  const { testUrl, developmentUrl } = readTestEnv();
  const url = assertSafeTestDatabaseUrl(testUrl, { developmentUrl, nodeEnv: process.env.NODE_ENV });
  const file = options.file === undefined ? undefined : assertKnownMigration(options.file);

  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
  await client.connect();
  try {
    await assertConnectedToTestDatabase(client);
  } finally {
    await client.end();
  }

  await runner({
    databaseUrl: url,
    dir: migrationsDir,
    direction,
    migrationsTable: 'pgmigrations',
    // "down" revierte solo una migración (la última, o la indicada en `file`); "up" aplica todas las
    // pendientes (o solo la indicada en `file`).
    ...(direction === 'down' ? { count: 1 } : {}),
    ...(file ? { file } : {}),
    ...(options.quiet ? { log: () => {} } : {}),
  });
};
