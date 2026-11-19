import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

// node-pg-migrate se sustituye por un doble que anota las llamadas: en este archivo NUNCA se aplica una
// migración. Todo lo demás del cableado (pg, la conexión, las guardas, el orden) es el real.
const runnerMock = vi.hoisted(() => vi.fn());
vi.mock('node-pg-migrate', () => ({ runner: runnerMock }));

import { runMigrateProductionCli } from './migrateProductionCli.js';

const SECRET = 's3cr3t-pw';
const PROD_URL = `postgresql://appuser:${SECRET}@dpg-abc123-a/dogapp_prod`;
// Confirmación correcta para PROD_URL: el nombre exacto de su base de datos.
const CONFIRM_ARGS = ['--confirm', 'dogapp_prod'];
const SENTINEL = 'CONEXIÓN REAL INTENTADA (bloqueada por el test)';

// Red bloqueada y vigilada: cualquier intento de abrir un socket, de resolver un nombre o de conectar
// con pg falla de forma ruidosa y queda contado. Así, «no conectó» es una afirmación comprobada y no
// una suposición, y un fallo de las guardas no puede llegar a tocar ninguna base de datos real.
let pgConnect: ReturnType<typeof vi.spyOn>;
let socketConnect: ReturnType<typeof vi.spyOn>;
let dnsLookup: ReturnType<typeof vi.spyOn>;
let dnsPromisesLookup: ReturnType<typeof vi.spyOn>;
let consoleError: MockInstance<typeof console.error>;
let consoleLog: MockInstance<typeof console.log>;

beforeEach(() => {
  runnerMock.mockReset();
  pgConnect = vi.spyOn(pg.Client.prototype, 'connect').mockImplementation((() => {
    throw new Error(SENTINEL);
  }) as never);
  socketConnect = vi.spyOn(net.Socket.prototype, 'connect').mockImplementation((() => {
    throw new Error(SENTINEL);
  }) as never);
  dnsLookup = vi.spyOn(dns, 'lookup').mockImplementation((() => {
    throw new Error(SENTINEL);
  }) as never);
  dnsPromisesLookup = vi.spyOn(dns.promises, 'lookup').mockImplementation((() => {
    throw new Error(SENTINEL);
  }) as never);
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const expectNoNetworkTouched = () => {
  expect(pgConnect).not.toHaveBeenCalled();
  expect(socketConnect).not.toHaveBeenCalled();
  expect(dnsLookup).not.toHaveBeenCalled();
  expect(dnsPromisesLookup).not.toHaveBeenCalled();
  expect(runnerMock).not.toHaveBeenCalled();
};

const errorOutput = () => consoleError.mock.calls.map((call) => call.join(' ')).join('\n');
const logOutput = () => consoleLog.mock.calls.map((call) => call.join(' ')).join('\n');

describe('control: los espías detectan un intento real de conexión', () => {
  it('abrir un socket, resolver un nombre o conectar con pg quedaría registrado y bloqueado', async () => {
    expect(() => net.connect(9, '127.0.0.1')).toThrow(SENTINEL);
    expect(() => dns.lookup('localhost', () => {})).toThrow(SENTINEL);
    // El doble de connect lanza de forma síncrona; en el código real, dentro de una función async, eso
    // se convierte en un rechazo (lo comprueba el siguiente test).
    expect(() => new pg.Client({ connectionString: PROD_URL }).connect()).toThrow(SENTINEL);
    expect(socketConnect).toHaveBeenCalled();
    expect(dnsLookup).toHaveBeenCalled();
    expect(pgConnect).toHaveBeenCalled();
  });

  it('un destino VÁLIDO con la confirmación correcta sí intenta conectar (una vez, con la conexión cortada) y no migra si falla', async () => {
    const code = await runMigrateProductionCli({
      env: { DATABASE_URL: PROD_URL },
      argv: CONFIRM_ARGS,
    });

    expect(code).toBe(1);
    expect(pgConnect).toHaveBeenCalledTimes(1); // el cableado real intentó conectar…
    expect(runnerMock).not.toHaveBeenCalled(); // …y, al fallar, no se aplicó nada
    expect(errorOutput()).toContain('ERROR');
    expect(errorOutput()).toContain('el fallo fue antes de migrar');
    expect(errorOutput()).not.toContain(SECRET);
  });

  it('el MISMO destino válido sin --confirm no llega a conectar (contraste con el test anterior)', async () => {
    const code = await runMigrateProductionCli({ env: { DATABASE_URL: PROD_URL }, argv: [] });

    expect(code).toBe(1);
    expectNoNetworkTouched();
    expect(errorOutput()).toContain('RECHAZADO');
  });
});

// Destinos que el script debe rechazar por su texto. Se ejecuta el CABLEADO REAL (pg + node-pg-migrate),
// no las dependencias simuladas: si alguna guarda fallara, `pgConnect` registraría un intento.
const FORBIDDEN: [string, { DATABASE_URL?: string; TEST_DATABASE_URL?: string }, string[]?][] = [
  ['DATABASE_URL ausente', {}],
  ['DATABASE_URL vacía', { DATABASE_URL: '' }],
  ['localhost', { DATABASE_URL: `postgresql://u:${SECRET}@localhost:5432/dogapp_prod` }],
  ['127.0.0.1', { DATABASE_URL: `postgresql://u:${SECRET}@127.0.0.1:5432/dogapp_prod` }],
  ['[::1]', { DATABASE_URL: `postgresql://u:${SECRET}@[::1]:5432/dogapp_prod` }],
  ['0.0.0.0', { DATABASE_URL: `postgresql://u:${SECRET}@0.0.0.0/dogapp_prod` }],
  ['127.1', { DATABASE_URL: `postgresql://u:${SECRET}@127.1/dogapp_prod` }],
  ['0x7f.1 (hexadecimal)', { DATABASE_URL: `postgresql://u:${SECRET}@0x7f.1/dogapp_prod` }],
  ['2130706433 (entero)', { DATABASE_URL: `postgresql://u:${SECRET}@2130706433/dogapp_prod` }],
  ['0177.0.0.1 (octal)', { DATABASE_URL: `postgresql://u:${SECRET}@0177.0.0.1/dogapp_prod` }],
  [
    '%6cocalhost (codificado)',
    { DATABASE_URL: `postgresql://u:${SECRET}@%6cocalhost/dogapp_prod` },
  ],
  ['socket Unix (%2F)', { DATABASE_URL: `postgresql://u:${SECRET}@%2Ftmp/dogapp_prod` }],
  ['sin host', { DATABASE_URL: 'postgresql:///dogapp_prod' }],
  ['?host=localhost', { DATABASE_URL: `${PROD_URL}?host=localhost` }],
  ['base dogapp_dev', { DATABASE_URL: `postgresql://u:${SECRET}@dpg-abc123-a/dogapp_dev` }],
  ['base dogapp_test', { DATABASE_URL: `postgresql://u:${SECRET}@dpg-abc123-a/dogapp_test` }],
  ['base sin sufijo _prod', { DATABASE_URL: `postgresql://u:${SECRET}@dpg-abc123-a/dogapp` }],
  [
    'base dogapp_dev_prod',
    { DATABASE_URL: `postgresql://u:${SECRET}@dpg-abc123-a/dogapp_dev_prod` },
  ],
  ['misma base que TEST_DATABASE_URL', { DATABASE_URL: PROD_URL, TEST_DATABASE_URL: PROD_URL }],
  ['TEST_DATABASE_URL ilegible', { DATABASE_URL: PROD_URL, TEST_DATABASE_URL: '???' }],
  ['URL con espacios', { DATABASE_URL: `${PROD_URL} ` }],
  ['otro esquema', { DATABASE_URL: `mysql://u:${SECRET}@dpg-abc123-a/dogapp_prod` }],
  // Orden «down» u otras, con un destino y una confirmación perfectamente válidos: se rechaza antes de
  // mirar la URL.
  [
    'down con destino y confirmación válidos',
    { DATABASE_URL: PROD_URL },
    ['down', ...CONFIRM_ARGS],
  ],
  [
    'redo con destino y confirmación válidos',
    { DATABASE_URL: PROD_URL },
    ['redo', ...CONFIRM_ARGS],
  ],
  [
    'up --count con destino y confirmación válidos',
    { DATABASE_URL: PROD_URL },
    ['up', '--count', '1', ...CONFIRM_ARGS],
  ],
];

describe('runMigrateProductionCli (cableado real, red bloqueada): destinos prohibidos', () => {
  it.each(FORBIDDEN)(
    '%s: se rechaza sin conectar, sin resolver nombres y sin migrar',
    async (_l, env, argv) => {
      // La confirmación es correcta (salvo que la fila indique otros argumentos): lo que se rechaza es el destino.
      const code = await runMigrateProductionCli({ env, argv: argv ?? CONFIRM_ARGS });

      expect(code).toBe(1);
      expectNoNetworkTouched();
      expect(errorOutput()).toContain('RECHAZADO');
      expect(errorOutput()).toContain('No se ha aplicado ninguna migración');
      expect(errorOutput()).not.toContain(SENTINEL); // se rechazó por la guarda, no por la conexión cortada
      expect(errorOutput()).not.toContain(SECRET);
      expect(errorOutput()).not.toContain('appuser');
      expect(logOutput()).toBe('');
    },
  );
});

// --confirm con un destino que, por lo demás, es PERFECTAMENTE VÁLIDO (PROD_URL): lo único que falla es la
// confirmación. Con el cableado real y la red bloqueada, ninguno llega a conectar, a resolver un nombre
// ni a migrar. El contraste es el test «un destino VÁLIDO con la confirmación correcta sí intenta conectar».
const CONFIRM_FAILURES: [string, string[], RegExp][] = [
  ['no se indica --confirm', [], /Falta --confirm/],
  ['solo «up»', ['up'], /Falta --confirm/],
  ['--confirm sin valor', ['--confirm'], /Falta --confirm/],
  ['--confirm con valor vacío', ['--confirm', ''], /Falta --confirm/],
  ['--confirm= vacío', ['--confirm='], /Falta --confirm/],
  ['otra base (dogapp_dev)', ['--confirm', 'dogapp_dev'], /no coincide/],
  ['la base de pruebas', ['--confirm', 'dogapp_test'], /no coincide/],
  ['mayúsculas distintas', ['--confirm', 'DOGAPP_PROD'], /no coincide/],
  ['espacio al final', ['--confirm', 'dogapp_prod '], /no coincide/],
  ['un prefijo', ['--confirm', 'dogapp_pro'], /no coincide/],
  ['el host en lugar de la base', ['--confirm', 'dpg-abc123-a'], /no coincide/],
  ['forma --confirm=otra', ['--confirm=otra_prod'], /no coincide/],
  ['con «up» y nombre incorrecto', ['up', '--confirm', 'otra_prod'], /no coincide/],
  ['--confirm repetido', [...CONFIRM_ARGS, ...CONFIRM_ARGS], /más de una vez/],
  // Error plausible: pegar la URL completa en --confirm. No debe repetirse en ningún mensaje.
  ['la URL completa (con contraseña) como confirmación', ['--confirm', PROD_URL], /no coincide/],
];

describe('--confirm (cableado real, red bloqueada): se valida ANTES de cualquier intento de conexión', () => {
  it.each(CONFIRM_FAILURES)(
    '%s: se aborta sin conectar, sin resolver nombres y sin migrar',
    async (_label, argv, message) => {
      const code = await runMigrateProductionCli({ env: { DATABASE_URL: PROD_URL }, argv });

      expect(code).toBe(1);
      expectNoNetworkTouched();
      expect(errorOutput()).toContain('RECHAZADO');
      expect(errorOutput()).toMatch(message);
      expect(errorOutput()).toContain('No se ha aplicado ninguna migración');
      expect(errorOutput()).not.toContain(SENTINEL); // lo rechazó la confirmación, no la conexión cortada
      expect(errorOutput()).not.toContain(SECRET);
      expect(errorOutput()).not.toContain('appuser');
      expect(logOutput()).toBe(''); // ni siquiera se anuncia «Conectando…»
    },
  );

  it('con la confirmación correcta el destino se anuncia y se intenta conectar exactamente una vez', async () => {
    const code = await runMigrateProductionCli({
      env: { DATABASE_URL: PROD_URL },
      argv: CONFIRM_ARGS,
    });

    expect(code).toBe(1); // la conexión está cortada por el test
    expect(pgConnect).toHaveBeenCalledTimes(1);
    expect(logOutput()).toContain('Destino aprobado y confirmado');
    expect(logOutput()).not.toContain(SECRET);
    expect(runnerMock).not.toHaveBeenCalled();
  });

  it('el rechazo de la confirmación es previo al de la URL solo en sintaxis: una URL prohibida con confirmación incorrecta da el error de la URL', async () => {
    const devUrl = `postgresql://u:${SECRET}@dpg-abc123-a/dogapp_dev`;

    const code = await runMigrateProductionCli({
      env: { DATABASE_URL: devUrl },
      argv: ['--confirm', 'otra_prod'],
    });

    expect(code).toBe(1);
    expectNoNetworkTouched();
    expect(errorOutput()).toMatch(/lista permitida/);
  });
});

// Mensajes de fallo según la fase. Aquí sí se sustituyen connect y migrate (por dobles sin red): se
// prueba el texto que ve quien ejecuta el script, no la conexión.
describe('mensajes de fallo y recuperación (transacciones por migración)', () => {
  const okClient = {
    query: async () => ({ rows: [{ name: 'dogapp_prod', comment: null }] }),
    end: async () => {},
  };

  it('si falla una migración, explica qué se aplicó, qué no y cómo recuperarse', async () => {
    const code = await runMigrateProductionCli({
      env: { DATABASE_URL: PROD_URL },
      argv: CONFIRM_ARGS,
      connect: async () => okClient,
      migrate: async () => {
        throw new Error('relation "pets" already exists');
      },
    });

    const output = errorOutput();
    expect(code).toBe(1);
    expect(output).toContain('ERROR durante las migraciones: relation "pets" already exists');
    expect(output).toContain('propia transacción');
    expect(output).toContain('no hay una transacción global');
    expect(output).toMatch(/falló NO se aplicó/);
    expect(output).toMatch(/anteriores, ya confirmadas, SÍ quedaron aplicadas/);
    expect(output).toContain('SELECT name, run_on FROM pgmigrations ORDER BY id');
    expect(output).toMatch(/MISMO comando/);
    expect(output).toContain('--confirm');
    expect(output).toMatch(/no revierte nada/);
    expect(output).not.toContain(SECRET);
    // Un fallo de migración no se presenta como un rechazo previo.
    expect(output).not.toContain('RECHAZADO');
    expect(output).not.toContain('No se ha aplicado ninguna migración');
  });

  it('si falla la conexión, dice que no se aplicó nada (no menciona recuperar migraciones)', async () => {
    const code = await runMigrateProductionCli({
      env: { DATABASE_URL: PROD_URL },
      argv: CONFIRM_ARGS,
      connect: async () => {
        throw new Error('ECONNREFUSED');
      },
    });

    expect(code).toBe(1);
    expect(errorOutput()).toContain('ERROR: ECONNREFUSED');
    expect(errorOutput()).toContain('No se ha aplicado ninguna migración');
    expect(errorOutput()).not.toContain('propia transacción');
  });

  it('un destino correcto y sin fallos termina con código 0 y lista lo aplicado', async () => {
    const code = await runMigrateProductionCli({
      env: { DATABASE_URL: PROD_URL },
      argv: ['up', ...CONFIRM_ARGS],
      connect: async () => okClient,
      migrate: async () => ['1700000000000_enable-citext'],
    });

    expect(code).toBe(0);
    expect(logOutput()).toContain('Migraciones aplicadas (1): 1700000000000_enable-citext');
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('código fuente del script de producción', () => {
  const SOURCES = [
    'migrateProduction.ts',
    'migrateProductionCli.ts',
    'productionMigration.ts',
    '../config/productionDatabase.ts',
  ];
  // Sin comentarios (hablan de .env o de «down» para explicar que NO se usan).
  const code = (file: string): string =>
    fs
      .readFileSync(path.join(import.meta.dirname, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

  it.each(SOURCES)('%s: no carga .env, no usa --envPath ni nada de src/testing', (file) => {
    const source = code(file);
    expect(source).not.toMatch(/loadEnvFile|dotenv|envPath|readTestEnv|loadTestEnv|\/testing\//);
    // Un archivo .env / .env.test nombrado como ruta o texto (precedido de comilla, «/» o «\»). No
    // coincide con `process.env` ni con `deps.env`.
    expect(source).not.toMatch(/['"`/\\]\.env\b/);
  });

  it('solo el cableado lee process.env, y una sola vez (como valor por defecto)', () => {
    expect(code('migrateProductionCli.ts').match(/process\.env/g)).toHaveLength(1);
    for (const file of [
      'migrateProduction.ts',
      'productionMigration.ts',
      '../config/productionDatabase.ts',
    ]) {
      expect(code(file)).not.toMatch(/process\.env/);
    }
  });

  it('solo aplica migraciones: la dirección es «up» y no existe ninguna ruta «down»', () => {
    expect(code('migrateProductionCli.ts')).toMatch(/direction:\s*'up'/);
    for (const file of SOURCES) {
      expect(code(file)).not.toMatch(/['"`]down['"`]|direction:\s*['"`]down|\bcount\s*:/);
    }
    expect(code('migrateProductionCli.ts').match(/runner\(/g)).toHaveLength(1);
  });

  it('no hay una transacción global: no se usa singleTransaction (comportamiento estándar: una por migración)', () => {
    for (const file of SOURCES) {
      expect(code(file)).not.toMatch(/singleTransaction|noTransaction|noLock|fake\s*:|dryRun/);
    }
    // Las opciones del runner son exactamente las acordadas, ninguna más.
    const runnerCall = /runner\(\{([\s\S]*?)\}\)/.exec(code('migrateProductionCli.ts'))?.[1] ?? '';
    const options = runnerCall
      .split(/,|\n/)
      .map((line) => line.trim().split(':')[0]?.trim())
      .filter((name) => name);
    expect(options).toEqual(['databaseUrl', 'dir', 'direction', 'migrationsTable', 'checkOrder']);
  });

  it('--confirm se valida, en el código, ANTES de la URL y de cualquier conexión', () => {
    const source = code('productionMigration.ts');
    const at = (text: string) => source.indexOf(text);
    const steps = [
      at('parseMigrationArgs(deps.argv)'), // sintaxis: --confirm existe
      at('assertSafeProductionDatabaseUrl(databaseUrl'), // destino válido, sin red
      at('confirm !== target.database'), // confirmación exacta, sin red
      at('deps.connect(url)'), // primera conexión
      at('assertConnectedToProductionDatabase(client'),
      at('deps.migrate(url)'), // primera migración
    ];

    expect(steps.every((position) => position > -1)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    // Y no hay ninguna otra llamada a connect ni a migrate fuera de ese flujo.
    expect(source.match(/deps\.connect\(/g)).toHaveLength(1);
    expect(source.match(/deps\.migrate\(/g)).toHaveLength(1);
  });

  it('node-pg-migrate solo se importa en el cableado', () => {
    for (const file of [
      'migrateProduction.ts',
      'productionMigration.ts',
      '../config/productionDatabase.ts',
    ]) {
      expect(code(file)).not.toMatch(/node-pg-migrate/);
    }
    expect(code('migrateProductionCli.ts')).toMatch(/from 'node-pg-migrate'/);
  });

  it('la entrada solo invoca al cableado (sin lógica propia)', () => {
    const entry = code('migrateProduction.ts').trim();
    expect(entry).toMatch(
      /^import \{ runMigrateProductionCli \} from '\.\/migrateProductionCli\.js';/,
    );
    expect(entry).toMatch(/process\.exitCode = await runMigrateProductionCli\(\);$/);
    // Solo dos sentencias: el import y la llamada (las líneas en blanco son comentarios retirados).
    expect(entry.split('\n').filter((line) => line.trim() !== '')).toHaveLength(2);
  });
});

describe('las migraciones de producción nunca se automatizan', () => {
  const read = (relative: string) =>
    JSON.parse(fs.readFileSync(path.join(import.meta.dirname, relative), 'utf8')) as {
      scripts: Record<string, string>;
    };
  const packages: [string, string][] = [
    ['package.json (raíz)', '../../../package.json'],
    ['server/package.json', '../../package.json'],
    ['client/package.json', '../../../client/package.json'],
    ['shared/package.json', '../../../shared/package.json'],
  ];

  it.each(packages)(
    '%s: ningún script, salvo el propio migrate:prod, ejecuta la migración',
    (_l, file) => {
      for (const [name, command] of Object.entries(read(file).scripts)) {
        if (name === 'migrate:prod') continue;
        expect(command, `${name} no debe invocar la migración de producción`).not.toMatch(
          /migrate:prod|migrateProduction/,
        );
      }
    },
  );

  it('migrate:prod existe en la raíz y en server, y solo ejecuta el script compilado', () => {
    expect(read('../../package.json').scripts['migrate:prod']).toBe(
      'node dist/scripts/migrateProduction.js',
    );
    // El «--» final es necesario para que npm entregue --confirm al script en lugar de interpretarlo él.
    expect(read('../../../package.json').scripts['migrate:prod']).toBe(
      'npm run migrate:prod -w server --',
    );
  });

  it('ningún gancho de npm (pre/post) ni script de arranque o build lo enlaza', () => {
    for (const [, file] of packages) {
      const names = Object.keys(read(file).scripts);
      expect(names).not.toContain('premigrate:prod');
      expect(names).not.toContain('postmigrate:prod');
      for (const hook of ['postinstall', 'prestart', 'start', 'prebuild', 'build', 'postbuild']) {
        expect(read(file).scripts[hook] ?? '').not.toMatch(/migrate/);
      }
    }
  });
});
