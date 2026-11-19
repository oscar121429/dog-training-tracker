import express, { type Express } from 'express';
import type pg from 'pg';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BackgroundTasks } from './auth/backgroundTasks.js';
import type { composeApp as ComposeAppFn, ComposeOptions } from './compose.js';
import {
  DEFAULT_SERVERLESS_POOL_MAX,
  createLazyHandler,
  handler,
  initVercelApp,
} from './vercel.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const okApp = (): Express => {
  const app = express();
  app.get('/ping', (_req, res) => {
    res.json({ pong: true });
  });
  return app;
};

describe('createLazyHandler', () => {
  it('delega en la aplicación de Express', async () => {
    const handle = createLazyHandler(async () => okApp());

    const response = await request(handle).get('/ping');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ pong: true });
  });

  it('inicializa UNA sola vez, también con peticiones simultáneas y posteriores', async () => {
    let calls = 0;
    const init = vi.fn(async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return okApp();
    });
    const handle = createLazyHandler(init);

    const responses = await Promise.all(
      Array.from({ length: 6 }, () => request(handle).get('/ping')),
    );
    await request(handle).get('/ping');

    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect(calls).toBe(1);
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('no inicializa nada hasta la primera petición', () => {
    const init = vi.fn(async () => okApp());

    createLazyHandler(init);

    expect(init).not.toHaveBeenCalled();
  });

  it('si la inicialización falla: 500 genérico, sin detalles, sin caché y con el detalle solo en el log', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handle = createLazyHandler(async () => {
      throw new Error('Variables de entorno inválidas: DATABASE_URL: falta');
    });

    const response = await request(handle).get('/ping');

    expect(response.status).toBe(500);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
    expect(JSON.stringify(response.body)).not.toContain('DATABASE_URL');
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(String(consoleError.mock.calls[0]?.[1])).toContain('DATABASE_URL');
  });

  it('un error que no es una instancia de Error no se vuelca al log ni a la respuesta', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handle = createLazyHandler(async () => {
      throw 'cadena-con-secreto';
    });

    const response = await request(handle).get('/ping');

    expect(response.status).toBe(500);
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain('cadena-con-secreto');
    expect(response.text).not.toContain('cadena-con-secreto');
  });

  it('el fallo NO se memoiza: la siguiente petición reintenta y se recupera', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const init = vi
      .fn<() => Promise<Express>>()
      .mockRejectedValueOnce(new Error('todavía no'))
      .mockResolvedValue(okApp());
    const handle = createLazyHandler(init);

    const first = await request(handle).get('/ping');
    const second = await request(handle).get('/ping');
    const third = await request(handle).get('/ping');

    expect([first.status, second.status, third.status]).toEqual([500, 200, 200]);
    expect(init).toHaveBeenCalledTimes(2);
  });

  it('las peticiones simultáneas comparten el mismo intento fallido (una sola inicialización)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const init = vi.fn(async (): Promise<Express> => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error('fallo');
    });
    const handle = createLazyHandler(init);

    const responses = await Promise.all(
      Array.from({ length: 4 }, () => request(handle).get('/ping')),
    );

    expect(responses.map((r) => r.status)).toEqual([500, 500, 500, 500]);
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('no mezcla estado entre peticiones: cada respuesta es independiente', async () => {
    const app = express();
    app.get('/eco/:valor', (req, res) => {
      res.locals.valor = req.params.valor;
      res.json({ valor: res.locals.valor });
    });
    const handle = createLazyHandler(async () => app);

    const responses = await Promise.all(
      ['a', 'b', 'c', 'd'].map((v) => request(handle).get(`/eco/${v}`)),
    );

    expect(responses.map((r) => r.body.valor)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('handler (exportado para api/index.mjs)', () => {
  it('es una función: importar el módulo no inicializa nada ni exige entorno', () => {
    expect(typeof handler).toBe('function');
  });
});

describe('initVercelApp', () => {
  const ENV = { DATABASE_URL: 'postgresql://usuario:clave@localhost:5432/base_de_pruebas' };

  const setup = (overrides: { env?: NodeJS.ProcessEnv; composeFails?: Error } = {}) => {
    const query = vi.fn(async (sql: string) => ({
      rows: [],
      rowCount: sql.includes('FROM sessions') ? 4 : 2,
    }));
    const end = vi.fn(async () => {});
    const pool = { query, end } as unknown as pg.Pool;
    const createPool = vi.fn((_url: string, _options?: { max?: number }) => pool);
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    const captured: { options?: ComposeOptions } = {};
    const app = okApp();
    const compose = vi.fn(async (options: ComposeOptions) => {
      captured.options = options;
      if (overrides.composeFails) throw overrides.composeFails;
      return { app, verificationService: {} as never };
    });
    const run = () =>
      initVercelApp({
        env: overrides.env ?? ENV,
        waitUntil,
        createPool,
        composeApp: compose as unknown as typeof ComposeAppFn,
      });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    return { run, createPool, compose, captured, waitUntil, query, end, pool, app };
  };

  it('abre el pool con 5 conexiones por defecto en serverless y compone la aplicación', async () => {
    const { run, createPool, compose, app } = setup();

    const result = await run();

    expect(result).toBe(app);
    expect(DEFAULT_SERVERLESS_POOL_MAX).toBe(5);
    expect(createPool).toHaveBeenCalledWith(ENV.DATABASE_URL, { max: 5 });
    expect(compose).toHaveBeenCalledTimes(1);
  });

  it('respeta DATABASE_POOL_MAX', async () => {
    const { run, createPool } = setup({ env: { ...ENV, DATABASE_POOL_MAX: '3' } });

    await run();

    expect(createPool).toHaveBeenCalledWith(ENV.DATABASE_URL, { max: 3 });
  });

  it('no sirve la web (sin clientDistDir) y no arranca temporizadores ni abre puertos', async () => {
    const { run, captured } = setup();
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

    await run();

    expect(captured.options?.clientDistDir).toBeUndefined();
    expect(setIntervalSpy).not.toHaveBeenCalled();
  });

  it('un entorno inválido falla ANTES de abrir el pool, nombrando variables y no valores', async () => {
    const { run, createPool, compose } = setup({
      env: { DATABASE_URL: 'esto-no-es-una-url-secreta', APP_ORIGIN: 'ftp://valor-secreto' },
    });

    const error = await run().catch((e: unknown) => e as Error);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/DATABASE_URL/);
    expect((error as Error).message).toMatch(/APP_ORIGIN/);
    expect((error as Error).message).not.toContain('esto-no-es-una-url-secreta');
    expect((error as Error).message).not.toContain('valor-secreto');
    expect(createPool).not.toHaveBeenCalled();
    expect(compose).not.toHaveBeenCalled();
  });

  it('en producción faltan variables obligatorias: lo dice por nombre', async () => {
    const { run } = setup({ env: { ...ENV, NODE_ENV: 'production' } });

    const error = await run().catch((e: unknown) => e as Error);

    for (const name of ['APP_ORIGIN', 'LOG_HASH_KEY', 'RESEND_API_KEY', 'EMAIL_FROM']) {
      expect((error as Error).message).toContain(name);
    }
  });

  it('si la composición falla, cierra el pool y relanza el error original', async () => {
    const failure = new Error('fallo al componer');
    const { run, end } = setup({ composeFails: failure });

    await expect(run()).rejects.toBe(failure);
    expect(end).toHaveBeenCalledTimes(1);
  });

  it('si además cerrar el pool falla, el error original no se tapa', async () => {
    const failure = new Error('fallo al componer');
    const { run, end } = setup({ composeFails: failure });
    end.mockRejectedValue(new Error('no se pudo cerrar'));

    await expect(run()).rejects.toBe(failure);
  });

  describe('tareas en segundo plano con waitUntil', () => {
    it('entrega a waitUntil el trabajo que lanza la aplicación (p. ej. el reenvío de verificación)', async () => {
      const { run, captured, waitUntil } = setup();
      await run();
      const background = captured.options?.background as BackgroundTasks;
      let done = false;

      background.run(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        done = true;
      });

      expect(waitUntil).toHaveBeenCalledTimes(1);
      await waitUntil.mock.calls[0]?.[0];
      expect(done).toBe(true);
    });

    it('un fallo del trabajo no rechaza la promesa de la plataforma y solo se registra su código', async () => {
      const { run, captured, waitUntil } = setup();
      await run();
      const background = captured.options?.background as BackgroundTasks;
      const lines: string[] = [];
      vi.spyOn(console, 'warn').mockImplementation((line: string) => {
        lines.push(line);
      });

      background.run(async () => {
        throw Object.assign(new Error('detalle-interno-secreto'), { code: 'ECONNRESET' });
      });

      await expect(waitUntil.mock.calls[0]?.[0]).resolves.toBeUndefined();
      const log = lines.join('\n');
      expect(log).toContain('verification_resend_failed');
      expect(log).toContain('ECONNRESET');
      expect(log).not.toContain('detalle-interno-secreto');
    });
  });

  describe('purga oportunista tras el login', () => {
    it('onLoginSucceeded dispara en segundo plano la limpieza de sesiones y de contadores caducados', async () => {
      const { run, captured, waitUntil, query } = setup();
      await run();

      captured.options?.onLoginSucceeded?.();

      // No se espera ni se ejecuta de forma síncrona...
      expect(query).not.toHaveBeenCalled();
      expect(waitUntil).toHaveBeenCalledTimes(1);
      // ...pero la plataforma la espera, y borra solo lo caducado.
      await waitUntil.mock.calls[0]?.[0];
      const statements = query.mock.calls.map((call) => String(call[0]));
      expect(statements.some((s) => /DELETE FROM sessions/.test(s))).toBe(true);
      expect(
        statements.some((s) => /DELETE FROM rate_limits WHERE reset_at <= now\(\)/.test(s)),
      ).toBe(true);
    });

    it('como mucho una limpieza por instancia y hora (varios logins seguidos no la repiten)', async () => {
      const { run, captured, waitUntil, query } = setup();
      await run();

      captured.options?.onLoginSucceeded?.();
      await waitUntil.mock.calls[0]?.[0];
      const afterFirst = query.mock.calls.length;
      captured.options?.onLoginSucceeded?.();
      captured.options?.onLoginSucceeded?.();

      expect(query.mock.calls.length).toBe(afterFirst);
      expect(waitUntil).toHaveBeenCalledTimes(1);
    });

    it('si la limpieza falla, el login no se ve afectado y solo se registra el código', async () => {
      const { run, captured, waitUntil, query } = setup();
      const lines: string[] = [];
      vi.spyOn(console, 'warn').mockImplementation((line: string) => {
        lines.push(line);
      });
      query.mockRejectedValue(
        Object.assign(new Error('detalle-interno-secreto'), { code: 'ECONNRESET' }),
      );
      await run();

      expect(() => captured.options?.onLoginSucceeded?.()).not.toThrow();
      await expect(waitUntil.mock.calls[0]?.[0]).resolves.toBeUndefined();

      const log = lines.join('\n');
      expect(log).toContain('session_purge_failed');
      expect(log).toContain('ECONNRESET');
      expect(log).not.toContain('detalle-interno-secreto');
    });

    it('cada inicialización tiene su propio limitador de limpieza (sin estado en el módulo)', async () => {
      const one = setup();
      const two = setup();
      await one.run();
      await two.run();

      one.captured.options?.onLoginSucceeded?.();
      await one.waitUntil.mock.calls[0]?.[0];
      two.captured.options?.onLoginSucceeded?.();

      expect(two.waitUntil).toHaveBeenCalledTimes(1);
    });
  });
});
