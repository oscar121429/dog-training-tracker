import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSecurityLogger } from '../logging/securityLog.js';
import { startSessionPurge } from './sessionPurge.js';

const HOUR = 60 * 60 * 1000;

const setup = () => {
  const lines: string[] = [];
  const logger = createSecurityLogger({ info: (l) => lines.push(l), warn: (l) => lines.push(l) });
  return { lines, logger };
};

const events = (lines: string[]) => lines.map((line) => JSON.parse(line));

describe('startSessionPurge', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('se ejecuta al arrancar y después cada intervalo', async () => {
    const { logger } = setup();
    const purge = vi.fn(async () => 0);
    const job = startSessionPurge({ purge, logger, intervalMs: HOUR });

    await vi.advanceTimersByTimeAsync(0);
    expect(purge).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(HOUR);
    expect(purge).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(HOUR * 3);
    expect(purge).toHaveBeenCalledTimes(5);

    await job.stop();
  });

  it('registra session_purged solo cuando borra algo, con el recuento', async () => {
    const { logger, lines } = setup();
    const purge = vi.fn<() => Promise<number>>();
    purge.mockResolvedValueOnce(0).mockResolvedValueOnce(7).mockResolvedValueOnce(0);
    const job = startSessionPurge({ purge, logger, intervalMs: HOUR });

    await vi.advanceTimersByTimeAsync(HOUR * 2);

    expect(events(lines)).toEqual([
      expect.objectContaining({ event: 'session_purged', level: 'info', count: 7 }),
    ]);
    await job.stop();
  });

  it('un fallo no se propaga, se registra solo el código del error y la siguiente ejecución sigue', async () => {
    const { logger, lines } = setup();
    const purge = vi.fn<() => Promise<number>>();
    purge
      .mockRejectedValueOnce(
        Object.assign(new Error('conexión rechazada postgresql://u:clave-secreta@db.interno/x'), {
          code: '57P01',
        }),
      )
      .mockResolvedValueOnce(2);
    const job = startSessionPurge({ purge, logger, intervalMs: HOUR });

    await vi.advanceTimersByTimeAsync(HOUR);

    expect(events(lines)).toEqual([
      expect.objectContaining({ event: 'session_purge_failed', level: 'warn', errorCode: '57P01' }),
      expect.objectContaining({ event: 'session_purged', count: 2 }),
    ]);
    const text = lines.join('\n');
    expect(text).not.toContain('clave-secreta');
    expect(text).not.toContain('db.interno');
    expect(text).not.toContain('postgresql');
    await job.stop();
  });

  it('un fallo con un error sin código registra su nombre, nunca su mensaje', async () => {
    const { logger, lines } = setup();
    const job = startSessionPurge({
      purge: async () => {
        throw new TypeError('contiene datos personales ana@example.com');
      },
      logger,
      intervalMs: HOUR,
    });

    await vi.advanceTimersByTimeAsync(0);

    expect(events(lines)[0]).toMatchObject({
      event: 'session_purge_failed',
      errorCode: 'TypeError',
    });
    expect(lines.join()).not.toContain('ana@example.com');
    await job.stop();
  });

  it('nunca hay dos ejecuciones a la vez', async () => {
    const { logger } = setup();
    let release: (count: number) => void = () => {};
    const purge = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          release = resolve;
        }),
    );
    const job = startSessionPurge({ purge, logger, intervalMs: HOUR });

    await vi.advanceTimersByTimeAsync(HOUR * 3);
    expect(purge).toHaveBeenCalledTimes(1);

    release(0);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(purge).toHaveBeenCalledTimes(2);

    release(0);
    await job.stop();
  });

  it('stop() detiene el temporizador: no hay más ejecuciones', async () => {
    const { logger } = setup();
    const purge = vi.fn(async () => 0);
    const job = startSessionPurge({ purge, logger, intervalMs: HOUR });
    await vi.advanceTimersByTimeAsync(0);

    await job.stop();
    await vi.advanceTimersByTimeAsync(HOUR * 5);

    expect(purge).toHaveBeenCalledTimes(1);
  });

  it('stop() espera a que termine la ejecución en curso (para cerrar el pool después)', async () => {
    const { logger } = setup();
    let release: (count: number) => void = () => {};
    const purge = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          release = resolve;
        }),
    );
    const job = startSessionPurge({ purge, logger, intervalMs: HOUR });
    await vi.advanceTimersByTimeAsync(0);

    let stopped = false;
    const stopping = (async () => {
      await job.stop();
      stopped = true;
    })();
    await vi.advanceTimersByTimeAsync(10);
    expect(stopped).toBe(false);

    release(0);
    await stopping;
    expect(stopped).toBe(true);
  });

  it('stop() es idempotente y no falla si no hay ejecución en curso', async () => {
    const { logger } = setup();
    const job = startSessionPurge({ purge: async () => 0, logger, intervalMs: HOUR });
    await vi.advanceTimersByTimeAsync(0);
    await job.stop();
    await expect(job.stop()).resolves.toBeUndefined();
  });

  it('un fallo del propio logger no tumba el proceso', async () => {
    const logger = createSecurityLogger({
      info: () => {
        throw new Error('disco lleno');
      },
      warn: () => {
        throw new Error('disco lleno');
      },
    });
    const job = startSessionPurge({
      purge: async () => {
        throw new Error('fallo');
      },
      logger,
      intervalMs: HOUR,
    });

    await expect(vi.advanceTimersByTimeAsync(HOUR)).resolves.toBeDefined();
    await job.stop();
  });
});

describe('startSessionPurge: robustez ante fallos', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('una excepción SÍNCRONA de purge también se captura y se registra', async () => {
    const { logger, lines } = setup();
    const purge = vi.fn<() => Promise<number>>(() => {
      throw Object.assign(new Error('fallo síncrono con ana@example.com'), { code: 'XX000' });
    });
    const job = startSessionPurge({ purge, logger, intervalMs: HOUR });

    await vi.advanceTimersByTimeAsync(HOUR);

    expect(events(lines)[0]).toMatchObject({ event: 'session_purge_failed', errorCode: 'XX000' });
    expect(purge).toHaveBeenCalledTimes(2);
    expect(lines.join('\n')).not.toContain('ana@example.com');
    await job.stop();
  });

  it('ningún fallo genera rechazos de promesa sin capturar (que terminarían el proceso)', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const { logger } = setup();
      const failingLogger = {
        log: () => {
          throw new Error('el logger también falla');
        },
      };
      const job = startSessionPurge({
        purge: async () => {
          throw new Error('fallo');
        },
        logger: failingLogger,
        intervalMs: HOUR,
      });
      const job2 = startSessionPurge({
        purge: async () => {
          throw new Error('fallo');
        },
        logger,
        intervalMs: HOUR,
      });

      await vi.advanceTimersByTimeAsync(HOUR * 3);
      await job.stop();
      await job2.stop();
      // Deja que Node procese los posibles rechazos pendientes.
      await vi.advanceTimersByTimeAsync(10);
    } finally {
      process.off('unhandledRejection', unhandled);
    }

    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe('startSessionPurge (temporizador real)', () => {
  it('el temporizador es unref: no mantiene vivo el proceso por sí solo', async () => {
    const created: { hasRef: () => boolean }[] = [];
    const original = globalThis.setInterval;
    const spy = vi.spyOn(globalThis, 'setInterval').mockImplementation(((
      ...args: Parameters<typeof setInterval>
    ) => {
      const timer = original(...args);
      created.push(timer);
      return timer;
    }) as typeof setInterval);

    const { logger } = setup();
    const job = startSessionPurge({ purge: async () => 0, logger, intervalMs: HOUR });
    try {
      expect(created).toHaveLength(1);
      expect(created[0]?.hasRef()).toBe(false);
    } finally {
      await job.stop();
      spy.mockRestore();
    }
  });
});
