import path from 'node:path';
import { runner } from 'node-pg-migrate';
import pg from 'pg';
import { readTestEnv } from './loadTestEnv.js';
import { assertConnectedToTestDatabase, assertSafeTestDatabaseUrl } from './testDatabase.js';

// Valida que el destino es una base de pruebas (URL y base realmente conectada) y aplica o revierte
// migraciones solo en ella. Lo usan el globalSetup de Vitest y el script migrate:*:test.
export const migrateTestDatabase = async (
  direction: 'up' | 'down',
  options: { quiet?: boolean } = {},
): Promise<void> => {
  const { testUrl, developmentUrl } = readTestEnv();
  const url = assertSafeTestDatabaseUrl(testUrl, { developmentUrl, nodeEnv: process.env.NODE_ENV });

  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
  await client.connect();
  try {
    await assertConnectedToTestDatabase(client);
  } finally {
    await client.end();
  }

  await runner({
    databaseUrl: url,
    dir: path.resolve(import.meta.dirname, '../../migrations'),
    direction,
    migrationsTable: 'pgmigrations',
    // "down" revierte solo la última migración; "up" aplica todas las pendientes.
    ...(direction === 'down' ? { count: 1 } : {}),
    ...(options.quiet ? { log: () => {} } : {}),
  });
};
