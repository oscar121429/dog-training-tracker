import { readdirSync } from 'node:fs';
import path from 'node:path';
import type pg from 'pg';
import { migrateTestDatabase } from './prepareTestDatabase.js';

// Apoyo de las pruebas de integración que revierten y vuelven a aplicar UNA migración concreta.
//
// node-pg-migrate no permite volver a aplicar una migración mientras haya otras POSTERIORES aplicadas
// ("Not run migration ... is preceding already run migration"). Si una prueba revierte «la suya» y luego
// hace un `up` general, cualquier migración añadida después hace fallar ese `up` y deja la base a medias.
// Estas funciones hacen que las pruebas no dependan de ser la última migración:
//  - revertWithLaterMigrations revierte primero las posteriores aplicadas (de la más reciente a la más
//    antigua) y después la indicada;
//  - restoreMigrations aplica todas las pendientes en orden y COMPRUEBA que no falta ninguna;
//  - withMigrationReverted las junta y restaura SIEMPRE (también si la prueba falla).
// Todas pasan por migrateTestDatabase, es decir, por las guardas de base de pruebas.

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');

// Nombres (sin extensión) de las migraciones del proyecto, en orden cronológico.
export const listMigrations = (): string[] =>
  readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .map((file) => path.parse(file).name)
    .sort();

// Migraciones POSTERIORES a `name` que están aplicadas, de la más reciente a la más antigua (el orden en
// que hay que revertirlas).
export const laterAppliedMigrations = (
  all: readonly string[],
  applied: readonly string[],
  name: string,
): string[] =>
  all
    .filter((candidate) => candidate > name && applied.includes(candidate))
    .sort()
    .reverse();

export const appliedMigrationNames = async (pool: pg.Pool): Promise<string[]> =>
  (await pool.query<{ name: string }>('SELECT name FROM pgmigrations ORDER BY id')).rows.map(
    (row) => row.name,
  );

export const revertWithLaterMigrations = async (pool: pg.Pool, name: string): Promise<void> => {
  const later = laterAppliedMigrations(listMigrations(), await appliedMigrationNames(pool), name);
  for (const migration of later) {
    await migrateTestDatabase('down', { quiet: true, file: migration });
  }
  await migrateTestDatabase('down', { quiet: true, file: name });
};

// Aplica lo pendiente en orden y falla si, aun así, falta alguna migración del proyecto.
export const restoreMigrations = async (pool: pg.Pool): Promise<void> => {
  await migrateTestDatabase('up', { quiet: true });
  const applied = await appliedMigrationNames(pool);
  const missing = listMigrations().filter((name) => !applied.includes(name));
  if (missing.length > 0) {
    throw new Error(`Tras restaurar siguen sin aplicar: ${missing.join(', ')}`);
  }
};

// Revierte `name` (con las posteriores), ejecuta `fn` y vuelve a dejar TODAS las migraciones aplicadas,
// aunque `fn` falle. Si `fn` falla, se relanza su error original.
export const withMigrationReverted = async <T>(
  pool: pg.Pool,
  name: string,
  fn: () => Promise<T>,
): Promise<T> => {
  try {
    await revertWithLaterMigrations(pool, name);
    return await fn();
  } finally {
    await restoreMigrations(pool);
  }
};
