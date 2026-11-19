import {
  UnsafeProductionDatabaseError,
  assertConnectedToProductionDatabase,
  assertSafeProductionDatabaseUrl,
  type QueryableClient,
} from '../config/productionDatabase.js';

// Orquestación de la migración de producción, separada del cableado real (scripts/migrateProduction.ts)
// para poder probar el ORDEN de las comprobaciones sin ninguna base de datos:
//
//   1. argumentos: solo «up» (opcional) y OBLIGATORIAMENTE --confirm <nombre_de_la_base>;
//   2. DATABASE_URL (y TEST_DATABASE_URL) por su texto — sin conectar;
//   3. el nombre de --confirm debe ser EXACTAMENTE el de la base validada en el paso 2 — sin conectar;
//   4. solo si lo anterior pasa, conectar y comprobar la base REAL (nombre y marca);
//   5. solo si eso pasa, aplicar las migraciones pendientes.
//
// Cualquier rechazo en 1, 2 o 3 termina antes de que `connect` o `migrate` se invoquen.
//
// Transacciones (comportamiento estándar de node-pg-migrate; NO hay una transacción global):
//  - Cada migración se ejecuta en su propia transacción: BEGIN; <SQL de la migración>; INSERT en
//    pgmigrations; COMMIT. La anotación en pgmigrations va dentro de la misma transacción.
//  - Si una migración falla, su transacción se deshace (el runner cierra la conexión y PostgreSQL
//    descarta la transacción abierta) y NO queda anotada. Las migraciones anteriores, ya confirmadas,
//    SÍ quedan aplicadas. Se corrige la causa y se vuelve a ejecutar el mismo comando: continúa por las
//    pendientes. Detalle del mensaje de recuperación en migrateProductionCli.ts.

export interface ProductionMigrationDeps {
  // Solo se leen estas dos variables; el resto del entorno no se consulta.
  env: { DATABASE_URL?: string | undefined; TEST_DATABASE_URL?: string | undefined };
  // Argumentos de la línea de órdenes (sin node ni el script).
  argv: readonly string[];
  // Abre una conexión de comprobación. Solo se invoca con un destino ya aprobado y confirmado.
  connect: (databaseUrl: string) => Promise<QueryableClient & { end(): Promise<void> }>;
  // Aplica las migraciones pendientes («up») y devuelve los nombres de las aplicadas.
  migrate: (databaseUrl: string) => Promise<string[]>;
  log: (message: string) => void;
}

export interface ProductionMigrationResult {
  database: string;
  applied: string[];
}

// Fallo ocurrido MIENTRAS se aplicaban migraciones (a diferencia de un rechazo previo o de un fallo de
// conexión, en los que no se había aplicado nada). La causa original queda en `cause`.
export class ProductionMigrationFailedError extends Error {}

const CONFIRM_FLAG = '--confirm';

const MISSING_CONFIRM_MESSAGE =
  'Falta --confirm <nombre_de_la_base>: escribe el nombre de la base de datos que vas a migrar ' +
  '(por ejemplo: --confirm dogapp_prod o --confirm dogapp_staging) y debe coincidir exactamente con el de DATABASE_URL';

// Argumentos admitidos, y solo estos: [up] --confirm <nombre>  |  [up] --confirm=<nombre>.
// «up» es opcional (es lo único que hace el script). Revertir (down), rehacer o cualquier otra orden u
// opción se rechaza, y --confirm es obligatorio. Es una función pura, sin acceso a red ni al entorno.
export const parseMigrationArgs = (argv: readonly string[]): { confirm: string } => {
  const tokens = argv[0] === 'up' ? argv.slice(1) : argv;
  let confirm: string | undefined;

  const setConfirm = (value: string): void => {
    if (confirm !== undefined) {
      throw new UnsafeProductionDatabaseError('--confirm se ha indicado más de una vez');
    }
    confirm = value;
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] as string;
    if (token === CONFIRM_FLAG) {
      const value = tokens[index + 1];
      if (value === undefined) throw new UnsafeProductionDatabaseError(MISSING_CONFIRM_MESSAGE);
      setConfirm(value);
      index += 1;
    } else if (token.startsWith(`${CONFIRM_FLAG}=`)) {
      setConfirm(token.slice(CONFIRM_FLAG.length + 1));
    } else {
      throw new UnsafeProductionDatabaseError(
        'Este script solo aplica migraciones («up») y exige --confirm <nombre_de_la_base>. ' +
          'No admite revertirlas ni ninguna otra orden ni opción',
      );
    }
  }

  if (confirm === undefined || confirm === '') {
    throw new UnsafeProductionDatabaseError(MISSING_CONFIRM_MESSAGE);
  }
  return { confirm };
};

export const runProductionMigration = async (
  deps: ProductionMigrationDeps,
): Promise<ProductionMigrationResult> => {
  // Fase 0: la sintaxis de los argumentos (incluido que --confirm exista). Sin entorno ni red.
  const { confirm } = parseMigrationArgs(deps.argv);

  // Fase 1: solo el texto de la URL. Si falla, no se ha tocado la red.
  const databaseUrl = deps.env.DATABASE_URL;
  const target = assertSafeProductionDatabaseUrl(databaseUrl, {
    testDatabaseUrl: deps.env.TEST_DATABASE_URL,
  });

  // Fase 1b: confirmación explícita, también ANTES de conectar. Comparación exacta (mayúsculas y
  // espacios incluidos) con la base ya validada: quien ejecuta tiene que escribir a propósito el destino.
  // El mensaje NUNCA repite lo escrito en --confirm: si alguien pegara por error la URL completa, la
  // contraseña acabaría en la terminal y en los logs.
  if (confirm !== target.database) {
    throw new UnsafeProductionDatabaseError(
      'El nombre indicado en --confirm no coincide con la base de DATABASE_URL ' +
        `(«${target.database}»). No se conecta ni se migra`,
    );
  }
  deps.log(
    `Destino aprobado y confirmado: base «${target.database}». Conectando para comprobarlo…`,
  );

  // Fase 2: conectado, lo que dice la propia base. `databaseUrl` es string aquí (la fase 1 lo exige).
  const url = databaseUrl as string;
  const client = await deps.connect(url);
  try {
    await assertConnectedToProductionDatabase(client, target);
  } finally {
    try {
      await client.end();
    } catch {
      // Un fallo al cerrar la conexión de comprobación no cambia el resultado de la comprobación.
    }
  }
  deps.log(`Base «${target.database}» verificada. Aplicando migraciones pendientes (solo «up»)…`);

  let applied: string[];
  try {
    applied = await deps.migrate(url);
  } catch (error) {
    throw new ProductionMigrationFailedError(
      error instanceof Error ? error.message : 'fallo desconocido',
      { cause: error },
    );
  }
  deps.log(
    applied.length === 0
      ? 'No había migraciones pendientes.'
      : `Migraciones aplicadas (${applied.length}): ${applied.join(', ')}`,
  );
  return { database: target.database, applied };
};
