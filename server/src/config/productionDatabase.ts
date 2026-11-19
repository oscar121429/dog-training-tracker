// Guardas para el script de migraciones de PRODUCCIÓN y STAGING (scripts/migrateProduction.ts). Se ejecutan en
// dos fases:
//
//  1. `assertSafeProductionDatabaseUrl`: solo mira el texto de la URL. Es una función pura: no abre
//     sockets, no resuelve nombres y no lee archivos ni el entorno. Si rechaza, no se llega a conectar.
//  2. `assertConnectedToProductionDatabase`: ya conectado, comprueba lo que dice la propia base de datos
//     (su nombre real y su comentario), porque una URL puede no decir la verdad.
//
// Los mensajes de error solo contienen nombres de variables, de parámetros y de bases de datos. Nunca
// la URL, el usuario, la contraseña ni el host.

export class UnsafeProductionDatabaseError extends Error {}

// Marca que llevan las bases de pruebas desechables en su comentario (COMMENT ON DATABASE). Es una copia
// de TEST_DATABASE_MARKER (src/testing/testDatabase.ts), porque src/testing no se compila a dist; un test
// comprueba que ambas coinciden.
export const DISPOSABLE_TEST_DB_MARKER = 'dogapp-disposable-test-db';

// Lista PERMITIDA de nombres: minúsculas, dígitos y guiones bajos, y acabado en «_prod» (producción) o
// «_staging» (entorno de pruebas desplegado en un servicio gestionado). Es una lista permitida (y no una de
// bloqueo de «dev» y «test») para que un nombre inesperado no pase por defecto.
const PRODUCTION_DATABASE_NAME = /^[a-z][a-z0-9_]*_(prod|staging)$/;
// Aun cumpliendo lo anterior, un nombre con un segmento «dev» o «test» (p. ej. dogapp_dev_prod o
// dogapp_test_staging) es una confusión probable: se rechaza.
const FORBIDDEN_NAME_SEGMENTS = new Set(['dev', 'development', 'test', 'testing']);

// Parámetros de conexión que se admiten en la URL. Todos los demás se rechazan: en `pg`, un parámetro de
// la consulta puede sobrescribir lo que dice el resto de la URL (?host= y ?port= sí lo hacen, y también
// ?user= y ?options=), y otros clientes o versiones futuras podrían hacerlo con ?dbname= o ?database=.
// Aceptar solo una lista corta evita que el host o el nombre comprobados no sean los usados.
const ALLOWED_QUERY_PARAMS = new Set(['sslmode', 'ssl', 'connect_timeout', 'application_name']);

export interface DatabaseTarget {
  host: string;
  port: string;
  database: string;
}

// Una parte de una dirección IPv4 escrita como lo hace inet_aton (la que usa el sistema operativo al
// resolver un «nombre»): decimal, octal (0…) o hexadecimal (0x…).
const parseIpv4Part = (part: string): number | null => {
  if (/^0x[0-9a-f]*$/i.test(part)) return part.length === 2 ? 0 : Number.parseInt(part, 16);
  if (/^0[0-7]*$/.test(part)) return Number.parseInt(part, 8) || 0;
  if (/^[1-9][0-9]*$/.test(part)) return Number.parseInt(part, 10);
  return null;
};

// Valor de 32 bits si `host` es una dirección IPv4 en cualquiera de las formas de inet_aton (1 a 4
// partes: 127.0.0.1, 127.1, 0x7f.1, 0177.0.0.1, 2130706433, 0x7f000001…); null si no lo es.
const parseIpv4 = (host: string): number | null => {
  const parts = host.split('.');
  if (parts.length > 4) return null;
  const numbers = parts.map(parseIpv4Part);
  if (numbers.some((n) => n === null)) return null;
  const values = numbers as number[];
  const last = values[values.length - 1] as number;
  const head = values.slice(0, -1);
  if (head.some((n) => n > 255) || last >= 256 ** (4 - head.length)) return null;
  return head.reduce((sum, n, i) => sum + n * 256 ** (3 - i), 0) + last;
};

// Recibe el host EFECTIVO (ver effectiveHost) y dice si apunta a esta máquina o no se puede asegurar que no.
const isLocalHost = (host: string): boolean => {
  if (host === '') return true; // sin host: `pg` usaría PGHOST o localhost
  if (host.includes('/') || host.includes('\\')) return true; // ruta de socket Unix (host que empieza por «/»)
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.includes(':')) {
    // IPv6. Solo se aceptan direcciones bien formadas; `::`, `::1`, las «mapeadas» (::ffff:…) y las
    // compatibles con IPv4 (::7f00:1) empiezan por «::»: se rechazan todas (un servicio gestionado usa nombres).
    return !/^[0-9a-f:.]+$/.test(host) || host.startsWith('::');
  }
  if (!/^[a-z0-9._-]+$/.test(host)) return true; // caracteres que no son de un nombre de host: no se da por bueno
  const ipv4 = parseIpv4(host);
  if (ipv4 !== null) {
    const firstOctet = Math.floor(ipv4 / 256 ** 3);
    return firstOctet === 127 || firstOctet === 0; // bucle local y «esta máquina» (0.0.0.0)
  }
  return false;
};

// El host al que `pg` se conectaría de verdad. `new URL` NO normaliza el host de un esquema que no es
// «especial» como postgresql: (0x7f.1 o 2130706433 se quedan como están), y `pg` (pg-connection-string)
// decodifica los «%» del host (%6cocalhost → localhost, %2Fvar%2Frun → /var/run, un socket Unix) y
// quita los corchetes de IPv6. Aquí se hace lo mismo para clasificar el destino real, no el literal.
const effectiveHost = (parsed: URL, variable: string): string => {
  const withoutBrackets = parsed.hostname.replace(/^\[(.+)\]$/, '$1');
  try {
    return decodeURIComponent(withoutBrackets).toLowerCase().replace(/\.$/, '');
  } catch {
    throw new UnsafeProductionDatabaseError(`${variable} no es una URL válida`);
  }
};

const parseTarget = (url: string, variable: string): DatabaseTarget => {
  // `pg` reescribe las URL con espacios o «%» mal formados antes de interpretarlas; para no analizar una
  // cosa y conectar a otra, esas URL se rechazan (se corrige el valor de la variable y se reintenta).
  if (/\s/.test(url) || /%(?![0-9a-f]{2})/i.test(url)) {
    throw new UnsafeProductionDatabaseError(
      `${variable} contiene espacios o secuencias «%» mal formadas: corrige el valor`,
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UnsafeProductionDatabaseError(`${variable} no es una URL válida`);
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) {
    throw new UnsafeProductionDatabaseError(`${variable} debe empezar por postgresql://`);
  }
  for (const name of parsed.searchParams.keys()) {
    if (!ALLOWED_QUERY_PARAMS.has(name.toLowerCase())) {
      throw new UnsafeProductionDatabaseError(
        `${variable} lleva el parámetro «${name.slice(0, 30)}», que no se admite ` +
          `(solo ${[...ALLOWED_QUERY_PARAMS].join(', ')}): podría cambiar el destino real de la conexión`,
      );
    }
  }
  let database: string;
  try {
    database = decodeURIComponent(parsed.pathname.slice(1));
  } catch {
    throw new UnsafeProductionDatabaseError(`${variable} no es una URL válida`);
  }
  return { host: effectiveHost(parsed, variable), port: parsed.port || '5432', database };
};

const sameTarget = (a: DatabaseTarget, b: DatabaseTarget): boolean =>
  a.host === b.host && a.port === b.port && a.database === b.database;

// Neon nombra el endpoint del pooler añadiendo «-pooler» a la primera etiqueta del host
// (ep-nombre-123456-pooler.region.aws.neon.tech). Recibe el host EFECTIVO (ver effectiveHost).
export const isPoolerHost = (host: string): boolean => /^[^.]*-pooler(\.|$)/.test(host);

export const isProductionDatabaseName = (name: string): boolean =>
  PRODUCTION_DATABASE_NAME.test(name) &&
  !name.split('_').some((segment) => FORBIDDEN_NAME_SEGMENTS.has(segment));

// Valida el destino ANTES de conectar. Devuelve el destino (host, puerto y nombre) si es aceptable y
// lanza UnsafeProductionDatabaseError si no. No tiene efectos: no abre sockets ni lee el entorno.
export const assertSafeProductionDatabaseUrl = (
  databaseUrl: string | undefined,
  options: { testDatabaseUrl?: string | undefined } = {},
): DatabaseTarget => {
  if (databaseUrl === undefined || databaseUrl.trim() === '') {
    throw new UnsafeProductionDatabaseError('DATABASE_URL no está definida en el entorno');
  }
  const target = parseTarget(databaseUrl, 'DATABASE_URL');

  if (isLocalHost(target.host)) {
    throw new UnsafeProductionDatabaseError(
      'DATABASE_URL apunta a la máquina local (localhost, loopback o sin host): no es producción ni staging',
    );
  }
  // El endpoint «-pooler» de Neon (PgBouncer en modo transacción) no sirve para migrar: el bloqueo de sesión
  // de node-pg-migrate y otras operaciones de sesión no funcionan a través de él. Las migraciones usan el
  // host DIRECTO; la aplicación en ejecución, el pooler. El mensaje no incluye el host.
  if (isPoolerHost(target.host)) {
    throw new UnsafeProductionDatabaseError(
      'DATABASE_URL usa un endpoint «-pooler» (pooler de conexiones): las migraciones deben ' +
        'ejecutarse contra el host DIRECTO de la base de datos, sin «-pooler»',
    );
  }
  if (!isProductionDatabaseName(target.database)) {
    throw new UnsafeProductionDatabaseError(
      `La base «${target.database.slice(0, 60)}» no está en la lista permitida: ` +
        'el nombre debe terminar en «_prod» o «_staging» (minúsculas, dígitos y «_»), sin segmentos «dev» ni «test»',
    );
  }

  // Contra la base de pruebas: si TEST_DATABASE_URL está definida, el destino no puede ser la misma base.
  // Si está definida pero no se puede interpretar, no se puede descartar que coincida: se rechaza.
  const testUrl = options.testDatabaseUrl;
  if (testUrl !== undefined && testUrl.trim() !== '') {
    const testTarget = parseTarget(testUrl, 'TEST_DATABASE_URL');
    if (sameTarget(target, testTarget)) {
      throw new UnsafeProductionDatabaseError(
        'DATABASE_URL apunta a la misma base que TEST_DATABASE_URL: no se migra producción ni staging sobre ella',
      );
    }
  }
  return target;
};

// Lo mínimo que necesita la comprobación de un cliente conectado (cumple pg.Client y es fácil de simular).
export interface QueryableClient {
  query(sql: string): Promise<{ rows: Record<string, unknown>[] }>;
}

// Segunda fase, ya conectado: la base REAL debe ser la esperada, su nombre debe seguir en la lista
// permitida y no debe llevar la marca de base de pruebas desechable en su comentario.
export const assertConnectedToProductionDatabase = async (
  client: QueryableClient,
  expected: DatabaseTarget,
): Promise<void> => {
  const result = await client.query(
    `SELECT current_database() AS name,
            (SELECT shobj_description(d.oid, 'pg_database')
             FROM pg_database d WHERE d.datname = current_database()) AS comment`,
  );
  const row = result.rows[0];
  const name = typeof row?.name === 'string' ? row.name : '';
  const comment = typeof row?.comment === 'string' ? row.comment : null;

  if (!isProductionDatabaseName(name)) {
    throw new UnsafeProductionDatabaseError(
      `Conectado a «${name.slice(0, 60)}», que no está en la lista permitida (debe terminar en «_prod» o «_staging»)`,
    );
  }
  if (name !== expected.database) {
    throw new UnsafeProductionDatabaseError(
      `Conectado a «${name.slice(0, 60)}», que no es la base indicada en DATABASE_URL («${expected.database.slice(0, 60)}»)`,
    );
  }
  // Cualquier comentario que contenga la marca (sin distinguir mayúsculas) basta para rechazar.
  if (comment !== null && comment.toLowerCase().includes(DISPOSABLE_TEST_DB_MARKER)) {
    throw new UnsafeProductionDatabaseError(
      `La base «${name}» está marcada como base de pruebas desechable (${DISPOSABLE_TEST_DB_MARKER}): ` +
        'no se migra producción ni staging sobre ella',
    );
  }
};
