import pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_MARKER } from '../testing/testDatabase.js';
import {
  DISPOSABLE_TEST_DB_MARKER,
  UnsafeProductionDatabaseError,
  assertConnectedToProductionDatabase,
  assertSafeProductionDatabaseUrl,
  isPoolerHost,
  isProductionDatabaseName,
  type QueryableClient,
} from './productionDatabase.js';

// Contraseña y usuario reconocibles: ningún mensaje de error puede contenerlos.
const SECRET = 's3cr3t-pw';
const USER = 'appuser';
const RENDER_INTERNAL = `postgresql://${USER}:${SECRET}@dpg-abc123-a/dogapp_prod`;
const RENDER_EXTERNAL = `postgresql://${USER}:${SECRET}@dpg-abc123-a.frankfurt-postgres.render.com/dogapp_prod?sslmode=require`;

const reject = (
  url: string | undefined,
  testDatabaseUrl?: string,
): UnsafeProductionDatabaseError => {
  try {
    assertSafeProductionDatabaseUrl(url, { testDatabaseUrl });
  } catch (error) {
    expect(error).toBeInstanceOf(UnsafeProductionDatabaseError);
    const message = (error as Error).message;
    // Nunca credenciales ni la URL completa en el mensaje.
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain(USER);
    expect(message).not.toContain('dpg-abc123');
    return error as UnsafeProductionDatabaseError;
  }
  throw new Error(`Se esperaba un rechazo para: ${String(url).replace(SECRET, '***')}`);
};

describe('assertSafeProductionDatabaseUrl: destinos aceptados', () => {
  it.each([
    ['URL interna de Render (sin puerto ni parámetros)', RENDER_INTERNAL],
    ['URL externa de Render con sslmode', RENDER_EXTERNAL],
    ['esquema postgres://', `postgres://${USER}:${SECRET}@dpg-abc123-a/dogapp_prod`],
    ['con puerto', `postgresql://${USER}:${SECRET}@dpg-abc123-a:5433/dogapp_prod`],
    [
      'otro nombre permitido',
      `postgresql://${USER}:${SECRET}@db.example.com/evolucion_canina_prod`,
    ],
    [
      'parámetros admitidos',
      `${RENDER_INTERNAL}?sslmode=require&connect_timeout=10&application_name=migrate`,
    ],
  ])('%s', (_label, url) => {
    const target = assertSafeProductionDatabaseUrl(url);
    expect(target.database).toMatch(/_prod$/);
    expect(target.host).not.toBe('');
  });

  it('devuelve host, puerto (5432 por defecto) y nombre, sin credenciales', () => {
    expect(assertSafeProductionDatabaseUrl(RENDER_EXTERNAL)).toEqual({
      host: 'dpg-abc123-a.frankfurt-postgres.render.com',
      port: '5432',
      database: 'dogapp_prod',
    });
  });
});

describe('assertSafeProductionDatabaseUrl: DATABASE_URL ausente o ilegible', () => {
  it.each([undefined, '', '   '])('rechaza %j', (value) => {
    expect(reject(value).message).toMatch(/DATABASE_URL no está definida/);
  });

  it.each([
    ['no es una URL', 'esto no es una url'],
    ['otro esquema (mysql)', `mysql://${USER}:${SECRET}@dpg-abc123-a/dogapp_prod`],
    ['http', `http://${USER}:${SECRET}@dpg-abc123-a/dogapp_prod`],
    ['sin esquema', `${USER}:${SECRET}@dpg-abc123-a/dogapp_prod`],
  ])('rechaza: %s', (_label, url) => {
    reject(url);
  });
});

describe('assertSafeProductionDatabaseUrl: rechazo de localhost y de «esta máquina»', () => {
  it.each([
    'localhost',
    'LOCALHOST',
    'localhost.',
    'foo.localhost',
    '127.0.0.1',
    '127.1',
    '0x7f.1',
    '2130706433', // 127.0.0.1 escrito como entero
    '127.255.255.254',
    '0.0.0.0',
    '[::1]',
    '[::]',
    '[::ffff:127.0.0.1]',
    '[::ffff:10.0.0.5]',
    // Formas de IPv4 que `new URL` NO normaliza con el esquema postgresql: pero que el sistema
    // operativo resuelve como 127.0.0.1 (inet_aton).
    '0177.0.0.1', // octal
    '017700000001', // octal en una sola parte
    '0x7f000001', // hexadecimal en una sola parte
    '0x7f.0.0.1',
    '127.0.1', // tres partes
    '0.0.0.1',
    '0',
    '[::127.0.0.1]', // IPv6 compatible con IPv4
    '[::7f00:1]',
    '[0:0:0:0:0:0:0:1]',
    // `pg` decodifica los «%» del host: estas formas se convierten en localhost o en un socket Unix.
    '%6cocalhost',
    '%6Cocalhost',
    '%6c%6f%63alhost',
    '%31%32%37.0.0.1',
    '127.0.0.%31',
    '%2Fvar%2Frun%2Fpostgresql', // socket Unix
    '%2f',
    '%5Cpipe', // barra invertida
  ])('rechaza el host %s aunque la base se llame «_prod»', (host) => {
    const error = reject(`postgresql://${USER}:${SECRET}@${host}:5432/dogapp_prod`);
    expect(error.message).toMatch(/máquina local/);
  });

  it('rechaza una URL sin host (conexión por socket local)', () => {
    reject(`postgresql://${USER}:${SECRET}@/dogapp_prod`);
    reject('postgresql:///dogapp_prod');
  });

  it('rechaza hosts con caracteres que no son de un nombre de host', () => {
    reject(`postgresql://${USER}:${SECRET}@dpg_abc%24x/dogapp_prod`);
    reject(`postgresql://${USER}:${SECRET}@dpg-abc%3Bx/dogapp_prod`);
  });

  it('rechaza URL con espacios o «%» mal formados (pg las reescribe antes de interpretarlas)', () => {
    reject(` ${RENDER_INTERNAL}`);
    reject(`${RENDER_INTERNAL}\n`);
    reject(`postgresql://${USER}:${SECRET}@dpg-abc123-a/dogapp_prod%zz`);
    reject(`postgresql://${USER}:${SECRET}@dpg-abc123-a/dogapp_prod%2`);
    reject(`postgresql://${USER}:${SECRET}@dpg abc/dogapp_prod`);
  });

  it('no rechaza nombres de servicio gestionado que contienen cifras o guiones', () => {
    for (const host of [
      'dpg-abc123-a',
      'dpg-d1a2b3c4d5e6f7g8-a.frankfurt-postgres.render.com',
      'db-127-0-0-1.example.com',
      '127.example.com', // un nombre, no una IP: no es 127.x.x.x
      '1.2.3.4.example.com',
      '8.8.8.8',
    ]) {
      expect(() =>
        assertSafeProductionDatabaseUrl(`postgresql://${USER}:${SECRET}@${host}/dogapp_prod`),
      ).not.toThrow();
    }
  });
});

describe('assertSafeProductionDatabaseUrl: lista permitida de nombres (_prod)', () => {
  it.each([
    'dogapp_dev',
    'dogapp_test',
    'dogapp',
    'dogapp_production',
    'DOGAPP_PROD',
    'Dogapp_Prod',
    'prod',
    '_prod',
    '1dogapp_prod',
    'dogapp_prod_old',
    'dogapp-prod',
    'dogapp_dev_prod',
    'dogapp_test_prod',
    'dev_prod',
    'dogapp_development_prod',
  ])('rechaza el nombre %s', (name) => {
    const error = reject(`postgresql://${USER}:${SECRET}@dpg-abc123-a/${name}`);
    expect(error.message).toMatch(/lista permitida/);
  });

  it('rechaza la URL sin nombre de base de datos', () => {
    reject(`postgresql://${USER}:${SECRET}@dpg-abc123-a`);
    reject(`postgresql://${USER}:${SECRET}@dpg-abc123-a/`);
  });

  it('rechaza nombres con barras o codificados para disfrazarlos', () => {
    reject(`postgresql://${USER}:${SECRET}@dpg-abc123-a/dogapp_dev/dogapp_prod`);
    reject(`postgresql://${USER}:${SECRET}@dpg-abc123-a/dogapp_dev%2Fx_prod`);
    reject(`postgresql://${USER}:${SECRET}@dpg-abc123-a/%64ogapp_dev`); // %64 = «d»: dogapp_dev
    reject(`postgresql://${USER}:${SECRET}@dpg-abc123-a/dogapp_prod%00`);
  });

  it('isProductionDatabaseName', () => {
    expect(isProductionDatabaseName('dogapp_prod')).toBe(true);
    expect(isProductionDatabaseName('evolucion_canina_prod')).toBe(true);
    expect(isProductionDatabaseName('dogapp_dev')).toBe(false);
    expect(isProductionDatabaseName('')).toBe(false);
  });
});

describe('assertSafeProductionDatabaseUrl: parámetros que podrían cambiar el destino real', () => {
  // En `pg`, estos parámetros de la consulta sobrescriben lo que dice el resto de la URL.
  it.each([
    'host=localhost',
    'host=%2Fvar%2Frun%2Fpostgresql',
    'hostaddr=127.0.0.1',
    'dbname=dogapp_dev',
    'database=dogapp_dev',
    'user=postgres',
    'port=5433',
    'options=-c%20search_path%3Dpublic',
    'service=local',
    'HOST=localhost',
    'sslmode=require&host=localhost',
  ])('rechaza ?%s', (query) => {
    const error = reject(`${RENDER_INTERNAL}?${query}`);
    expect(error.message).toMatch(/parámetro/);
  });
});

describe('assertSafeProductionDatabaseUrl: comparación con TEST_DATABASE_URL', () => {
  const TEST_URL = `postgresql://${USER}:${SECRET}@localhost:5432/dogapp_test`;

  it('acepta cuando TEST_DATABASE_URL apunta a otra base (o no está definida)', () => {
    expect(() =>
      assertSafeProductionDatabaseUrl(RENDER_INTERNAL, { testDatabaseUrl: TEST_URL }),
    ).not.toThrow();
    expect(() =>
      assertSafeProductionDatabaseUrl(RENDER_INTERNAL, { testDatabaseUrl: undefined }),
    ).not.toThrow();
    expect(() =>
      assertSafeProductionDatabaseUrl(RENDER_INTERNAL, { testDatabaseUrl: '' }),
    ).not.toThrow();
  });

  it('rechaza si es exactamente la misma base (misma URL)', () => {
    const error = reject(RENDER_INTERNAL, RENDER_INTERNAL);
    expect(error.message).toMatch(/TEST_DATABASE_URL/);
  });

  it('rechaza si es la misma base aunque cambien credenciales, parámetros o el esquema', () => {
    reject(RENDER_INTERNAL, `postgres://otro:otra@dpg-abc123-a:5432/dogapp_prod?sslmode=disable`);
    reject(
      RENDER_EXTERNAL,
      `postgresql://u:p@DPG-ABC123-A.FRANKFURT-POSTGRES.RENDER.COM/dogapp_prod`,
    );
  });

  it('rechaza si TEST_DATABASE_URL está definida pero no se puede interpretar', () => {
    const error = reject(RENDER_INTERNAL, 'no-es-una-url');
    expect(error.message).toMatch(/TEST_DATABASE_URL/);
  });

  it('una base en otro servidor o puerto con el mismo nombre no cuenta como la misma', () => {
    expect(() =>
      assertSafeProductionDatabaseUrl(RENDER_INTERNAL, {
        testDatabaseUrl: `postgresql://u:p@dpg-otro-a/dogapp_prod`,
      }),
    ).not.toThrow();
  });
});

describe('assertSafeProductionDatabaseUrl: es una función pura (no toca red ni entorno)', () => {
  it('no lee process.env: el resultado solo depende de sus argumentos', () => {
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgresql://u:p@localhost/dogapp_dev';
    try {
      expect(assertSafeProductionDatabaseUrl(RENDER_INTERNAL).database).toBe('dogapp_prod');
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });
});

const fakeClient = (row: Record<string, unknown> | undefined) => {
  const query = vi.fn(async (_sql: string) => ({ rows: row ? [row] : [] }));
  return { client: { query } satisfies QueryableClient, query };
};
const EXPECTED = { host: 'dpg-abc123-a', port: '5432', database: 'dogapp_prod' };

describe('assertConnectedToProductionDatabase (base realmente conectada)', () => {
  it('acepta la base esperada, sin comentario o con un comentario cualquiera', async () => {
    for (const comment of [null, '', 'base de producción de Evolución Canina']) {
      const { client } = fakeClient({ name: 'dogapp_prod', comment });
      await expect(assertConnectedToProductionDatabase(client, EXPECTED)).resolves.toBeUndefined();
    }
  });

  it('rechaza si la base realmente conectada no es la de la URL', async () => {
    const { client } = fakeClient({ name: 'otra_prod', comment: null });
    await expect(assertConnectedToProductionDatabase(client, EXPECTED)).rejects.toThrow(
      /no es la base indicada/,
    );
  });

  it.each(['dogapp_dev', 'dogapp_test', 'dogapp', ''])(
    'rechaza si la base conectada se llama %j',
    async (name) => {
      const { client } = fakeClient({ name, comment: null });
      await expect(assertConnectedToProductionDatabase(client, EXPECTED)).rejects.toBeInstanceOf(
        UnsafeProductionDatabaseError,
      );
    },
  );

  it('rechaza una base llamada «_prod» que lleva la marca de base de pruebas desechable', async () => {
    const { client } = fakeClient({ name: 'dogapp_prod', comment: DISPOSABLE_TEST_DB_MARKER });
    await expect(assertConnectedToProductionDatabase(client, EXPECTED)).rejects.toThrow(
      /desechable/,
    );
  });

  it.each([
    'DOGAPP-DISPOSABLE-TEST-DB',
    ` ${DISPOSABLE_TEST_DB_MARKER} `,
    `copia de datos. ${DISPOSABLE_TEST_DB_MARKER}`,
  ])(
    'rechaza la marca aunque cambien mayúsculas, espacios o haya texto extra: %j',
    async (comment) => {
      const { client } = fakeClient({ name: 'dogapp_prod', comment });
      await expect(assertConnectedToProductionDatabase(client, EXPECTED)).rejects.toThrow(
        /desechable/,
      );
    },
  );

  it('si la base no devuelve fila, rechaza (no da nada por bueno)', async () => {
    const { client } = fakeClient(undefined);
    await expect(assertConnectedToProductionDatabase(client, EXPECTED)).rejects.toBeInstanceOf(
      UnsafeProductionDatabaseError,
    );
  });

  it('solo lee: una única SELECT, sin ninguna sentencia que escriba', async () => {
    const { client, query } = fakeClient({ name: 'dogapp_prod', comment: null });
    await assertConnectedToProductionDatabase(client, EXPECTED);

    expect(query).toHaveBeenCalledTimes(1);
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql.trim()).toMatch(/^SELECT/i);
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|COMMENT\s+ON)\b/i);
  });

  it('el mensaje nombra la base, no credenciales', async () => {
    const { client } = fakeClient({ name: 'dogapp_dev', comment: null });
    await expect(assertConnectedToProductionDatabase(client, EXPECTED)).rejects.toThrow(
      /dogapp_dev/,
    );
  });
});

// Prueba diferencial contra `pg`: la guarda es útil solo si analiza la URL igual que quien la va a usar.
// `new pg.Client({ connectionString })` interpreta la URL como lo hará la conexión real (pg-connection-
// string) y NO conecta hasta que se llama a connect().
describe('la guarda interpreta la URL igual que pg (sin conectar)', () => {
  const pgView = (url: string) => {
    const client = new pg.Client({ connectionString: url });
    return {
      host: String(client.host).toLowerCase(),
      database: client.database,
      port: String(client.port),
    };
  };

  it.each([
    RENDER_INTERNAL,
    RENDER_EXTERNAL,
    `postgresql://${USER}:${SECRET}@dpg-abc123-a:5433/dogapp_prod`,
    `postgres://${USER}:${SECRET}@DPG-ABC123-A.Frankfurt-Postgres.Render.com/evolucion_canina_prod`,
    // Host legítimo con guiones codificados: pg lo decodifica (dpg-abc123-a); la guarda debe hacer lo mismo.
    `postgresql://${USER}:${SECRET}@dpg%2Dabc123%2Da/dogapp_prod`,
    `postgresql://${USER}:${SECRET}@dpg%2dabc123%2da.frankfurt-postgres.render.com/dogapp_prod`,
  ])('para una URL aceptada, el host, el puerto y la base coinciden con los de pg: %#', (url) => {
    const target = assertSafeProductionDatabaseUrl(url);
    expect(pgView(url)).toEqual({
      host: target.host,
      database: target.database,
      port: target.port,
    });
  });

  it('los vectores con «%» eran un rechazo necesario: pg los convertiría en localhost o en un socket Unix', () => {
    const host = (value: string) =>
      pgView(`postgresql://${USER}:${SECRET}@${value}/dogapp_prod`).host;

    expect(host('%6cocalhost')).toBe('localhost');
    expect(host('%6Cocalhost')).toBe('localhost');
    expect(host('%31%32%37.0.0.1')).toBe('127.0.0.1');
    expect(host('%2Fvar%2Frun%2Fpostgresql')).toBe('/var/run/postgresql');
  });

  it('un parámetro ?host= sobrescribe el host en pg (por eso los parámetros no admitidos se rechazan)', () => {
    const view = pgView(`${RENDER_INTERNAL}?host=localhost&port=5433`);

    expect(view.host).toBe('localhost');
    expect(view.port).toBe('5433');
    expect(() => assertSafeProductionDatabaseUrl(`${RENDER_INTERNAL}?host=localhost`)).toThrow(
      /parámetro/,
    );
  });

  it('en esta versión de pg el nombre de la base sale de la ruta, pero ?database=/?dbname= se rechazan igualmente', () => {
    // Otros clientes (libpq usa dbname) o versiones futuras podrían interpretarlos: no se admiten.
    expect(pgView(`${RENDER_INTERNAL}?database=dogapp_dev`).database).toBe('dogapp_prod');
    for (const param of ['database=dogapp_dev', 'dbname=dogapp_dev']) {
      expect(() => assertSafeProductionDatabaseUrl(`${RENDER_INTERNAL}?${param}`)).toThrow(
        /parámetro/,
      );
    }
  });

  it('una URL sin host haría que pg use PGHOST o localhost (por eso se rechaza)', () => {
    const previous = process.env.PGHOST;
    delete process.env.PGHOST;
    try {
      expect(pgView(`postgresql://${USER}:${SECRET}@dpg-abc123-a`).host).toBe('dpg-abc123-a');
      expect(pgView('postgresql:///dogapp_prod').host).toBe('localhost');
    } finally {
      if (previous !== undefined) process.env.PGHOST = previous;
    }
    expect(() => assertSafeProductionDatabaseUrl('postgresql:///dogapp_prod')).toThrow(
      /máquina local/,
    );
  });

  it('el nombre de la base que calcula la guarda es el que usará pg, también codificado', () => {
    const url = `postgresql://${USER}:${SECRET}@dpg-abc123-a/%64ogapp_prod`; // %64 = «d»
    expect(assertSafeProductionDatabaseUrl(url).database).toBe('dogapp_prod');
    expect(pgView(url).database).toBe('dogapp_prod');
  });
});

describe('marca de bases desechables', () => {
  it('coincide con la de las pruebas de integración (src/testing no se compila a dist)', () => {
    expect(DISPOSABLE_TEST_DB_MARKER).toBe(TEST_DATABASE_MARKER);
  });
});

describe('assertSafeProductionDatabaseUrl: endpoint «-pooler» de Neon', () => {
  const NEON_DIRECT = `postgresql://${USER}:${SECRET}@ep-cool-123456.eu-central-1.aws.neon.tech/dogapp_prod?sslmode=verify-full`;
  const NEON_POOLER = `postgresql://${USER}:${SECRET}@ep-cool-123456-pooler.eu-central-1.aws.neon.tech/dogapp_prod?sslmode=verify-full`;

  it('acepta el host directo de Neon', () => {
    expect(assertSafeProductionDatabaseUrl(NEON_DIRECT).database).toBe('dogapp_prod');
  });

  it.each([
    ['host del pooler', NEON_POOLER],
    ['en mayúsculas', NEON_POOLER.replace('-pooler', '-POOLER')],
    ['con puerto', NEON_POOLER.replace('/dogapp_prod', ':5432/dogapp_prod')],
    ['con punto final en el host', NEON_POOLER.replace('.tech/', '.tech./')],
    ['con % en el host (lo que decodifica pg)', NEON_POOLER.replace('-pooler', '%2Dpooler')],
  ])('rechaza el endpoint del pooler: %s', (_label, url) => {
    const error = reject(url);
    expect(error.message).toMatch(/-pooler/);
    expect(error.message).toMatch(/DIRECTO/);
  });

  it('el mensaje no incluye el host, el usuario ni la contraseña', () => {
    const { message } = reject(NEON_POOLER);
    expect(message).not.toContain('ep-cool');
    expect(message).not.toContain('neon.tech');
    expect(message).not.toContain(SECRET);
  });

  it('no confunde hosts que solo contienen «pooler» en otro lugar', () => {
    expect(isPoolerHost('ep-cool-123456.eu-central-1.aws.neon.tech')).toBe(false);
    expect(isPoolerHost('pooler.example.com')).toBe(false);
    expect(isPoolerHost('mi-pooler-db.example.com')).toBe(false);
    expect(isPoolerHost('ep-cool-123456-pooler.eu-central-1.aws.neon.tech')).toBe(true);
    expect(isPoolerHost('db-pooler')).toBe(true);
  });
});
