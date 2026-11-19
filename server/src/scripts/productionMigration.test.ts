import { describe, expect, it, vi } from 'vitest';
import {
  DISPOSABLE_TEST_DB_MARKER,
  UnsafeProductionDatabaseError,
  type QueryableClient,
} from '../config/productionDatabase.js';
import {
  ProductionMigrationFailedError,
  parseMigrationArgs,
  runProductionMigration,
} from './productionMigration.js';

const SECRET = 's3cr3t-pw';
const PROD_URL = `postgresql://appuser:${SECRET}@dpg-abc123-a/dogapp_prod`;
const CONNECTED = 'CONEXIÓN INTENTADA';
// Argumentos válidos para PROD_URL: la confirmación es el nombre exacto de su base de datos.
const CONFIRM_ARGS = ['--confirm', 'dogapp_prod'];

// Dependencias instrumentadas: si el código llega a conectar o a migrar, lo hace con un error
// reconocible y queda registrado en `calls`. Ninguna abre un socket ni usa una base de datos.
const makeDeps = (
  env: { DATABASE_URL?: string; TEST_DATABASE_URL?: string },
  options: {
    argv?: string[];
    row?: Record<string, unknown>;
    connectFails?: boolean;
    applied?: string[];
  } = {},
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
          return { rows: options.row ? [options.row] : [{ name: 'dogapp_prod', comment: null }] };
        }),
        end: vi.fn(async () => {
          calls.push('end');
        }),
      };
    },
  );
  const migrate = vi.fn(async (_url: string) => {
    calls.push('migrate');
    return options.applied ?? ['1700000000000_enable-citext'];
  });
  const deps = {
    env,
    argv: options.argv ?? CONFIRM_ARGS,
    connect,
    migrate,
    log: (message: string) => logs.push(message),
  };
  return { deps, calls, logs, connect, migrate };
};

// Cada destino debe rechazarse por su texto, sin llegar a `connect`.
const FORBIDDEN_DESTINATIONS: [string, { DATABASE_URL?: string; TEST_DATABASE_URL?: string }][] = [
  ['DATABASE_URL ausente', {}],
  ['DATABASE_URL vacía', { DATABASE_URL: '' }],
  ['localhost', { DATABASE_URL: `postgresql://u:${SECRET}@localhost:5432/dogapp_prod` }],
  ['127.0.0.1', { DATABASE_URL: `postgresql://u:${SECRET}@127.0.0.1/dogapp_prod` }],
  ['loopback IPv6', { DATABASE_URL: `postgresql://u:${SECRET}@[::1]/dogapp_prod` }],
  ['loopback en octal', { DATABASE_URL: `postgresql://u:${SECRET}@0177.0.0.1/dogapp_prod` }],
  ['loopback en entero', { DATABASE_URL: `postgresql://u:${SECRET}@2130706433/dogapp_prod` }],
  ['localhost codificado', { DATABASE_URL: `postgresql://u:${SECRET}@%6cocalhost/dogapp_prod` }],
  [
    'socket Unix',
    { DATABASE_URL: `postgresql://u:${SECRET}@%2Fvar%2Frun%2Fpostgresql/dogapp_prod` },
  ],
  ['sin host', { DATABASE_URL: 'postgresql:///dogapp_prod' }],
  ['base de desarrollo', { DATABASE_URL: `postgresql://u:${SECRET}@dpg-abc123-a/dogapp_dev` }],
  ['base de pruebas', { DATABASE_URL: `postgresql://u:${SECRET}@dpg-abc123-a/dogapp_test` }],
  ['nombre sin _prod', { DATABASE_URL: `postgresql://u:${SECRET}@dpg-abc123-a/dogapp` }],
  ['nombre en mayúsculas', { DATABASE_URL: `postgresql://u:${SECRET}@dpg-abc123-a/DOGAPP_PROD` }],
  ['sin nombre de base', { DATABASE_URL: `postgresql://u:${SECRET}@dpg-abc123-a/` }],
  ['host forzado por parámetro', { DATABASE_URL: `${PROD_URL}?host=localhost` }],
  ['la misma base que TEST_DATABASE_URL', { DATABASE_URL: PROD_URL, TEST_DATABASE_URL: PROD_URL }],
  ['TEST_DATABASE_URL ilegible', { DATABASE_URL: PROD_URL, TEST_DATABASE_URL: 'no-es-una-url' }],
  ['URL no válida', { DATABASE_URL: 'esto no es una url' }],
  ['otro esquema', { DATABASE_URL: `mysql://u:${SECRET}@dpg-abc123-a/dogapp_prod` }],
];

describe('runProductionMigration: los destinos prohibidos se rechazan sin conectar', () => {
  it.each(FORBIDDEN_DESTINATIONS)('%s', async (_label, env) => {
    const { deps, connect, migrate, calls, logs } = makeDeps(env, { connectFails: true });

    const error = await runProductionMigration(deps).catch((e: unknown) => e);

    // Se rechaza por la guarda, NO porque la conexión fallara: si se hubiera intentado conectar, el
    // error sería «CONEXIÓN INTENTADA».
    expect(error).toBeInstanceOf(UnsafeProductionDatabaseError);
    expect((error as Error).message).not.toContain(CONNECTED);
    // Rechazó la guarda de la URL (la confirmación es válida), no la falta de --confirm.
    expect((error as Error).message).not.toMatch(/--confirm/);
    expect(connect).not.toHaveBeenCalled();
    expect(migrate).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    // Ni el mensaje ni el registro dejan ver credenciales.
    expect((error as Error).message).not.toContain(SECRET);
    expect(logs.join('\n')).not.toContain(SECRET);
    expect(logs).toEqual([]);
  });
});

describe('runProductionMigration: solo «up» (cualquier otra orden u opción se rechaza)', () => {
  // Todos llevan una confirmación correcta y un destino válido: lo único que está mal es el argumento.
  it.each([
    ['down', ...CONFIRM_ARGS],
    ['redo', ...CONFIRM_ARGS],
    ['rollback', ...CONFIRM_ARGS],
    ['up', '--count', '1', ...CONFIRM_ARGS],
    ['up', 'down', ...CONFIRM_ARGS],
    ['--down', ...CONFIRM_ARGS],
    ['-d', ...CONFIRM_ARGS],
    ['UP', ...CONFIRM_ARGS],
    ['up', 'up', ...CONFIRM_ARGS],
    ['up', '--file', 'x', ...CONFIRM_ARGS],
    [...CONFIRM_ARGS, 'down'],
    [...CONFIRM_ARGS, 'extra'],
    [...CONFIRM_ARGS, '--count', '1'],
    ['-c', 'dogapp_prod'],
    ['--confirmar', 'dogapp_prod'],
    ['--confirm-database', 'dogapp_prod'],
    [''],
    [' ', ...CONFIRM_ARGS],
    ['--confirm=dogapp_prod', '--file', 'x'],
  ])('rechaza los argumentos %j sin conectar', async (...argv) => {
    const { deps, connect, migrate, calls } = makeDeps(
      { DATABASE_URL: PROD_URL },
      { argv, connectFails: true },
    );

    const error = await runProductionMigration(deps).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafeProductionDatabaseError);
    expect((error as Error).message).toMatch(/solo aplica migraciones/);
    expect((error as Error).message).not.toContain(CONNECTED);
    expect(connect).not.toHaveBeenCalled();
    expect(migrate).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});

describe('runProductionMigration: --confirm <nombre_de_la_base> (se valida ANTES de conectar)', () => {
  // `connectFails: true`: si el código llegara a conectar, el error sería «CONEXIÓN INTENTADA». Cada caso
  // comprueba que el error es el de la confirmación y que no hubo ni conexión ni migración.
  const expectAbortedBeforeConnecting = async (
    argv: string[],
    message: RegExp,
    env: { DATABASE_URL?: string; TEST_DATABASE_URL?: string } = { DATABASE_URL: PROD_URL },
  ) => {
    const { deps, connect, migrate, calls, logs } = makeDeps(env, { argv, connectFails: true });

    const error = await runProductionMigration(deps).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafeProductionDatabaseError);
    expect((error as Error).message).toMatch(message);
    expect((error as Error).message).not.toContain(CONNECTED);
    expect((error as Error).message).not.toContain(SECRET);
    expect(connect).not.toHaveBeenCalled();
    expect(migrate).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    // Ni siquiera se anuncia «Conectando…»: se aborta antes.
    expect(logs).toEqual([]);
  };

  it.each([
    ['sin ningún argumento', []],
    ['solo «up»', ['up']],
    ['--confirm sin valor', ['--confirm']],
    ['«up» y --confirm sin valor', ['up', '--confirm']],
    ['--confirm con valor vacío', ['--confirm', '']],
    ['--confirm= vacío', ['--confirm=']],
  ])('falta la confirmación (%s): se aborta sin conectar', async (_label, argv) => {
    await expectAbortedBeforeConnecting(argv, /Falta --confirm/);
  });

  it.each([
    ['otra base de datos (dogapp_dev)', ['--confirm', 'dogapp_dev']],
    ['la base de pruebas (dogapp_test)', ['--confirm', 'dogapp_test']],
    ['mayúsculas distintas', ['--confirm', 'DOGAPP_PROD']],
    ['mayúsculas mezcladas', ['--confirm', 'dogapp_PROD']],
    ['con un espacio al final', ['--confirm', 'dogapp_prod ']],
    ['con un espacio al principio', ['--confirm', ' dogapp_prod']],
    ['un prefijo', ['--confirm', 'dogapp_pro']],
    ['con un sufijo', ['--confirm', 'dogapp_prod2']],
    ['sin el sufijo _prod', ['--confirm', 'dogapp']],
    ['solo «prod»', ['--confirm', 'prod']],
    ['el host en lugar de la base', ['--confirm', 'dpg-abc123-a']],
    ['la URL completa', ['--confirm', PROD_URL]],
    ['forma --confirm=nombre incorrecta', ['--confirm=dogapp_dev']],
    ['con «up» y nombre incorrecto', ['up', '--confirm', 'otra_prod']],
    ['con salto de línea', ['--confirm', 'dogapp_prod\n']],
    ['con carácter nulo', ['--confirm', 'dogapp_prod\0']],
  ])('la confirmación no coincide (%s): se aborta sin conectar', async (_label, argv) => {
    await expectAbortedBeforeConnecting(argv, /no coincide con la base de DATABASE_URL/);
  });

  it.each([
    ['--confirm repetido', ['--confirm', 'dogapp_prod', '--confirm', 'dogapp_prod']],
    ['las dos formas a la vez', ['--confirm=dogapp_prod', '--confirm', 'dogapp_prod']],
  ])('%s: se aborta sin conectar', async (_label, argv) => {
    await expectAbortedBeforeConnecting(argv, /más de una vez/);
  });

  it.each([
    ['--confirm nombre', ['--confirm', 'dogapp_prod']],
    ['--confirm=nombre', ['--confirm=dogapp_prod']],
    ['up --confirm nombre', ['up', '--confirm', 'dogapp_prod']],
    ['up --confirm=nombre', ['up', '--confirm=dogapp_prod']],
  ])(
    'con la confirmación correcta (%s) sí se continúa: conectar, comprobar y migrar',
    async (_label, argv) => {
      const { deps, calls } = makeDeps({ DATABASE_URL: PROD_URL }, { argv });

      await runProductionMigration(deps);

      expect(calls).toEqual(['connect', 'query', 'end', 'migrate']);
    },
  );

  it('la confirmación se compara con el nombre YA DECODIFICADO de la base (el que usará pg)', async () => {
    const url = `postgresql://appuser:${SECRET}@dpg-abc123-a/%64ogapp_prod`; // %64 = «d»
    const accepted = makeDeps({ DATABASE_URL: url }, { argv: ['--confirm', 'dogapp_prod'] });
    await runProductionMigration(accepted.deps);
    expect(accepted.calls).toEqual(['connect', 'query', 'end', 'migrate']);

    await expectAbortedBeforeConnecting(['--confirm', '%64ogapp_prod'], /no coincide/, {
      DATABASE_URL: url,
    });
  });

  describe('orden de las comprobaciones previas a la conexión', () => {
    it('1.º la sintaxis: sin --confirm se aborta aunque DATABASE_URL ni siquiera exista', async () => {
      await expectAbortedBeforeConnecting([], /Falta --confirm/, {});
    });

    it('2.º el destino: una URL prohibida se rechaza aunque la confirmación sea correcta', async () => {
      const localUrl = `postgresql://appuser:${SECRET}@localhost/dogapp_prod`;
      await expectAbortedBeforeConnecting(CONFIRM_ARGS, /máquina local/, {
        DATABASE_URL: localUrl,
      });
    });

    it('2.º el destino: una URL prohibida se rechaza antes de mirar una confirmación incorrecta', async () => {
      const devUrl = `postgresql://appuser:${SECRET}@dpg-abc123-a/dogapp_dev`;
      await expectAbortedBeforeConnecting(['--confirm', 'otra_prod'], /lista permitida/, {
        DATABASE_URL: devUrl,
      });
    });

    it('3.º la confirmación: se compara con la base ya validada, también con TEST_DATABASE_URL definida', async () => {
      await expectAbortedBeforeConnecting(['--confirm', 'dogapp_dev'], /no coincide/, {
        DATABASE_URL: PROD_URL,
        TEST_DATABASE_URL: `postgresql://u:p@localhost:5432/dogapp_test`,
      });
    });

    it('una confirmación incorrecta no se corrige ni se adivina: ni se anuncia el destino ni se registra nada', async () => {
      const { deps, logs } = makeDeps({ DATABASE_URL: PROD_URL }, { argv: ['--confirm', 'otra'] });

      await expect(runProductionMigration(deps)).rejects.toThrow(/no coincide/);

      expect(logs).toEqual([]);
    });
  });
});

describe('parseMigrationArgs (función pura)', () => {
  it.each([
    [['--confirm', 'dogapp_prod']],
    [['--confirm=dogapp_prod']],
    [['up', '--confirm', 'dogapp_prod']],
    [['up', '--confirm=dogapp_prod']],
  ])('%j → { confirm: "dogapp_prod" }', (argv) => {
    expect(parseMigrationArgs(argv)).toEqual({ confirm: 'dogapp_prod' });
  });

  it('el nombre se devuelve tal cual, sin recortar ni cambiar mayúsculas', () => {
    expect(parseMigrationArgs(['--confirm', ' Dogapp_Prod '])).toEqual({
      confirm: ' Dogapp_Prod ',
    });
  });

  it.each([[[]], [['up']], [['--confirm']], [['--confirm', '']], [['--confirm=']]])(
    '%j → falta la confirmación',
    (argv) => {
      expect(() => parseMigrationArgs(argv)).toThrow(/Falta --confirm/);
    },
  );

  it.each([[['down']], [['up', 'down']], [['--confirm', 'x', 'down']], [['-c', 'x']]])(
    '%j → orden u opción no admitida',
    (argv) => {
      expect(() => parseMigrationArgs(argv)).toThrow(UnsafeProductionDatabaseError);
    },
  );

  it('no lee el entorno ni los argumentos del proceso: solo el parámetro', () => {
    const previous = process.argv;
    process.argv = ['node', 'x', '--confirm', 'otra_prod'];
    try {
      expect(parseMigrationArgs(['--confirm', 'dogapp_prod'])).toEqual({ confirm: 'dogapp_prod' });
    } finally {
      process.argv = previous;
    }
  });
});

describe('runProductionMigration: comprobación de la base realmente conectada', () => {
  it('orden exacto: conectar, comprobar, cerrar la conexión y solo entonces migrar', async () => {
    const { deps, calls, migrate } = makeDeps({ DATABASE_URL: PROD_URL });

    const result = await runProductionMigration(deps);

    expect(calls).toEqual(['connect', 'query', 'end', 'migrate']);
    expect(migrate).toHaveBeenCalledTimes(1);
    expect(migrate).toHaveBeenCalledWith(PROD_URL);
    expect(result).toEqual({ database: 'dogapp_prod', applied: ['1700000000000_enable-citext'] });
  });

  it('el anuncio de destino solo aparece tras validar y confirmar, y antes de conectar', async () => {
    const { deps, logs, calls } = makeDeps({ DATABASE_URL: PROD_URL });
    const order: string[] = [];
    deps.log = (message: string) => order.push(`log:${message.slice(0, 29)}`);
    deps.connect.mockImplementationOnce(async () => {
      order.push('connect');
      return {
        query: async () => ({ rows: [{ name: 'dogapp_prod', comment: null }] }),
        end: async () => {},
      };
    });

    await runProductionMigration(deps);

    expect(order.slice(0, 2)).toEqual(['log:Destino aprobado y confirmado', 'connect']);
    expect(logs).toEqual([]); // el log original no se usó: se sustituyó arriba
    expect(calls).toEqual(['migrate']);
  });

  it('si falla una migración se informa como fallo de migración (no como rechazo ni como fallo de conexión)', async () => {
    const { deps, calls } = makeDeps({ DATABASE_URL: PROD_URL });
    const cause = new Error('relation "x" already exists');
    deps.migrate.mockImplementationOnce(async () => {
      calls.push('migrate');
      throw cause;
    });

    const error = await runProductionMigration(deps).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProductionMigrationFailedError);
    expect(error).not.toBeInstanceOf(UnsafeProductionDatabaseError);
    expect((error as Error).message).toBe('relation "x" already exists');
    expect((error as Error).cause).toBe(cause);
    // La comprobación previa se hizo y la conexión de comprobación se cerró antes de migrar.
    expect(calls).toEqual(['connect', 'query', 'end', 'migrate']);
  });

  it('un fallo de conexión no se presenta como fallo de migración', async () => {
    const { deps } = makeDeps({ DATABASE_URL: PROD_URL }, { connectFails: true });

    const error = await runProductionMigration(deps).catch((e: unknown) => e);

    expect(error).not.toBeInstanceOf(ProductionMigrationFailedError);
    expect((error as Error).message).toBe(CONNECTED);
  });

  it('la base realmente conectada lleva la marca de pruebas: se cierra la conexión y NO se migra', async () => {
    const { deps, calls, migrate } = makeDeps(
      { DATABASE_URL: PROD_URL },
      { row: { name: 'dogapp_prod', comment: DISPOSABLE_TEST_DB_MARKER } },
    );

    await expect(runProductionMigration(deps)).rejects.toThrow(/desechable/);

    expect(calls).toEqual(['connect', 'query', 'end']);
    expect(migrate).not.toHaveBeenCalled();
  });

  it('la base real no es la de la URL (por ejemplo, la URL miente): se cierra y NO se migra', async () => {
    const { deps, calls, migrate } = makeDeps(
      { DATABASE_URL: PROD_URL },
      { row: { name: 'dogapp_dev', comment: null } },
    );

    await expect(runProductionMigration(deps)).rejects.toBeInstanceOf(
      UnsafeProductionDatabaseError,
    );

    expect(calls).toEqual(['connect', 'query', 'end']);
    expect(migrate).not.toHaveBeenCalled();
  });

  it('si no se puede conectar, el error se propaga y no se migra', async () => {
    const { deps, migrate } = makeDeps({ DATABASE_URL: PROD_URL }, { connectFails: true });

    await expect(runProductionMigration(deps)).rejects.toThrow(CONNECTED);

    expect(migrate).not.toHaveBeenCalled();
  });

  it('un fallo al cerrar la conexión de comprobación no cambia el resultado', async () => {
    const { deps, migrate } = makeDeps({ DATABASE_URL: PROD_URL });
    deps.connect.mockImplementationOnce(async () => ({
      query: async () => ({ rows: [{ name: 'dogapp_prod', comment: null }] }),
      end: async () => {
        throw new Error('fallo al cerrar');
      },
    }));

    await expect(runProductionMigration(deps)).resolves.toMatchObject({ database: 'dogapp_prod' });
    expect(migrate).toHaveBeenCalledTimes(1);
  });

  it('informa del destino sin mostrar credenciales ni la URL', async () => {
    const { deps, logs } = makeDeps({ DATABASE_URL: PROD_URL });

    await runProductionMigration(deps);

    const output = logs.join('\n');
    expect(output).toContain('dogapp_prod');
    expect(output).not.toContain(SECRET);
    expect(output).not.toContain('appuser');
    expect(output).not.toContain('dpg-abc123');
    expect(output).toMatch(/enable-citext/);
  });

  it('sin migraciones pendientes lo dice', async () => {
    const { deps, logs } = makeDeps({ DATABASE_URL: PROD_URL }, { applied: [] });

    await runProductionMigration(deps);

    expect(logs.join('\n')).toMatch(/No había migraciones pendientes/);
  });

  it('solo lee DATABASE_URL y TEST_DATABASE_URL del entorno recibido (no del proceso)', async () => {
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = PROD_URL; // el entorno real del proceso no debe influir
    try {
      const { deps, connect } = makeDeps({});
      await expect(runProductionMigration(deps)).rejects.toThrow(/DATABASE_URL no está definida/);
      expect(connect).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });
});
