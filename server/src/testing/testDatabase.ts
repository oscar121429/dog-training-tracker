import type pg from 'pg';

// Guardas para que las pruebas de integración nunca toquen una base que no sea de pruebas.
// Los mensajes de error contienen solo nombres de base de datos y host, nunca credenciales.

export class UnsafeTestDatabaseError extends Error {}

const TEST_DATABASE_NAME = /^[a-z0-9_]*_test$/i;

interface DatabaseTarget {
  host: string;
  port: string;
  database: string;
}

const parseTarget = (url: string, variable: string): DatabaseTarget => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UnsafeTestDatabaseError(`${variable} no es una URL válida`);
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) {
    throw new UnsafeTestDatabaseError(`${variable} debe empezar por postgresql://`);
  }
  return {
    host: parsed.hostname.toLowerCase(),
    port: parsed.port || '5432',
    database: decodeURIComponent(parsed.pathname.slice(1)),
  };
};

// URL de desarrollo contra la que se compara la de pruebas. Prioridad: DATABASE_URL de .env; si no
// hay .env, la variable de entorno, salvo que sea idéntica a la de pruebas: en los workers de
// Vitest la configuración sobrescribe DATABASE_URL con la URL de pruebas y compararla consigo
// misma bloquearía siempre. Los otros casos peligrosos (que .env apunte a la base de pruebas, o
// que la variable apunte a otra base) se siguen detectando.
export const resolveDevelopmentUrl = (sources: {
  fileValue: string | undefined;
  envValue: string | undefined;
  testUrl: string | undefined;
}): string | undefined => {
  if (sources.fileValue) return sources.fileValue;
  if (sources.envValue && sources.envValue !== sources.testUrl) return sources.envValue;
  return undefined;
};

export const isTestDatabaseName = (name: string): boolean => TEST_DATABASE_NAME.test(name);

// Valida la URL de la base de pruebas antes de conectar. Devuelve la misma URL si es segura.
export const assertSafeTestDatabaseUrl = (
  testUrl: string | undefined,
  options: { developmentUrl?: string; nodeEnv?: string } = {},
): string => {
  if (!testUrl) {
    throw new UnsafeTestDatabaseError(
      'Falta TEST_DATABASE_URL: defínela en .env.test (ver .env.example)',
    );
  }
  if (options.nodeEnv === 'production') {
    throw new UnsafeTestDatabaseError(
      'Las pruebas de integración no se ejecutan con NODE_ENV=production',
    );
  }

  const target = parseTarget(testUrl, 'TEST_DATABASE_URL');
  if (!isTestDatabaseName(target.database)) {
    throw new UnsafeTestDatabaseError(
      `La base "${target.database}" no parece de pruebas: su nombre debe terminar en "_test"`,
    );
  }

  if (options.developmentUrl) {
    let development: DatabaseTarget | undefined;
    try {
      development = parseTarget(options.developmentUrl, 'DATABASE_URL');
    } catch {
      development = undefined;
    }
    if (
      development &&
      development.host === target.host &&
      development.port === target.port &&
      development.database === target.database
    ) {
      throw new UnsafeTestDatabaseError(
        `TEST_DATABASE_URL apunta a la misma base que DATABASE_URL ("${target.database}")`,
      );
    }
  }

  return testUrl;
};

// Segunda barrera: comprueba la base realmente conectada, no solo lo que dice la URL.
export const assertConnectedToTestDatabase = async (
  client: pg.Pool | pg.PoolClient | pg.Client,
): Promise<void> => {
  const result = await client.query<{ name: string }>('SELECT current_database() AS name');
  const name = result.rows[0]?.name ?? '';
  if (!isTestDatabaseName(name)) {
    throw new UnsafeTestDatabaseError(
      `Conectado a "${name}", que no es una base de pruebas (debe terminar en "_test")`,
    );
  }
};

// Vacía todas las tablas de aplicación (no la de migraciones). Solo funciona en bases *_test.
export const resetTestDatabase = async (pool: pg.Pool): Promise<void> => {
  const client = await pool.connect();
  try {
    await assertConnectedToTestDatabase(client);
    const tables = await client.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'pgmigrations'`,
    );
    if (tables.rows.length === 0) return;
    const names = tables.rows.map((row) => client.escapeIdentifier(row.tablename)).join(', ');
    await client.query(`TRUNCATE TABLE ${names} RESTART IDENTITY CASCADE`);
  } finally {
    client.release();
  }
};
