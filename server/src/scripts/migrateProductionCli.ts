import path from 'node:path';
import { runner } from 'node-pg-migrate';
import pg from 'pg';
import { UnsafeProductionDatabaseError } from '../config/productionDatabase.js';
import {
  ProductionMigrationFailedError,
  runProductionMigration,
  type ProductionMigrationDeps,
} from './productionMigration.js';

// Cableado real (pg y node-pg-migrate) de la migración de producción. La entrada es
// scripts/migrateProduction.ts; este módulo no ejecuta nada al importarse, para poder probarlo.
//
// Reglas (vigiladas por tests de código fuente y de comportamiento):
//  - Solo lee DATABASE_URL (y TEST_DATABASE_URL, para compararla) de las variables de entorno del
//    proceso. NO carga ningún archivo .env, no usa --envPath ni nada de src/testing.
//  - Solo aplica migraciones («up») y exige --confirm <nombre_de_la_base>. No existe ninguna ruta de
//    código que las revierta.
//  - No se invoca desde ningún script de build, arranque ni despliegue: es siempre una orden manual.

// Desde server/dist/scripts (o server/src/scripts con tsx) hasta server/migrations.
const migrationsDir = path.resolve(import.meta.dirname, '../../migrations');

const realDeps: Pick<ProductionMigrationDeps, 'connect' | 'migrate'> = {
  // Conexión SOLO de comprobación: se abre únicamente con un destino ya aprobado y confirmado.
  connect: async (databaseUrl) => {
    const client = new pg.Client({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 10_000,
    });
    await client.connect();
    return client;
  },
  migrate: async (databaseUrl) => {
    // Transacciones: se deja el comportamiento estándar de node-pg-migrate, a propósito SIN
    // `singleTransaction` (no hay una transacción global). Cada migración se ejecuta en su propia
    // transacción y, si falla, solo se deshace esa; las anteriores ya confirmadas se conservan.
    const applied = await runner({
      databaseUrl,
      dir: migrationsDir,
      direction: 'up',
      migrationsTable: 'pgmigrations',
      checkOrder: true,
    });
    return applied.map((migration) => migration.name);
  },
};

// Mensaje que se muestra si falla una migración. Es el procedimiento de recuperación.
export const MIGRATION_FAILED_HELP = [
  'Cada migración se ejecuta en su propia transacción (comportamiento estándar de node-pg-migrate; no hay una transacción global):',
  '  - La migración que falló NO se aplicó: su transacción se deshizo (rollback) y no quedó anotada en pgmigrations.',
  '  - Las anteriores, ya confirmadas, SÍ quedaron aplicadas. En la salida, cada «### MIGRATION … (UP) ###» es una migración que',
  '    se intentó; la última es la que falló.',
  'Para recuperarte:',
  '  1. Comprueba el estado: SELECT name, run_on FROM pgmigrations ORDER BY id;',
  '  2. Corrige la causa del fallo (la migración fallida no está aplicada, así que puede corregirse; las aplicadas no se editan).',
  '  3. Vuelve a ejecutar EL MISMO comando (con --confirm): continúa por las migraciones pendientes.',
  'Este script no revierte nada. Si hubiera dudas sobre la integridad de los datos, restaura la copia de seguridad.',
].join('\n');

// Devuelve el código de salida (0 correcto, 1 rechazado o fallido). Los parámetros opcionales
// sustituyen piezas en las pruebas; sin ellos usa el entorno y la línea de órdenes reales.
export const runMigrateProductionCli = async (
  overrides: Partial<ProductionMigrationDeps> = {},
): Promise<number> => {
  const deps: ProductionMigrationDeps = {
    env: process.env,
    argv: process.argv.slice(2),
    log: (message) => console.log(message),
    ...realDeps,
    ...overrides,
  };
  try {
    await runProductionMigration(deps);
    return 0;
  } catch (error) {
    if (error instanceof UnsafeProductionDatabaseError) {
      // Estos rechazos (argumentos, destino, confirmación, base conectada) ocurren siempre antes de aplicar nada.
      console.error(`RECHAZADO: ${error.message}\nNo se ha aplicado ninguna migración.`);
    } else if (error instanceof ProductionMigrationFailedError) {
      // Falló mientras se aplicaban migraciones. Solo se muestra el mensaje, nunca la URL.
      console.error(`ERROR durante las migraciones: ${error.message}\n${MIGRATION_FAILED_HELP}`);
    } else {
      // Cualquier otro fallo (p. ej. no se pudo conectar) ocurre antes de aplicar nada.
      console.error(
        `ERROR: ${error instanceof Error ? error.message : 'fallo desconocido'}\n` +
          'No se ha aplicado ninguna migración (el fallo fue antes de migrar).',
      );
    }
    return 1;
  }
};
