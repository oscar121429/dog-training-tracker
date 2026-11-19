import { describe, expect, it, vi } from 'vitest';
import { createSecurityLogger } from '../logging/securityLog.js';
import { createBackgroundTasks } from './backgroundTasks.js';
import { createOpportunisticPurge } from './opportunisticPurge.js';

const HOUR = 60 * 60 * 1000;

const setup = (options: { purge?: () => Promise<number>; minIntervalMs?: number } = {}) => {
  const lines: string[] = [];
  const logger = createSecurityLogger({ info: (l) => lines.push(l), warn: (l) => lines.push(l) });
  const background = createBackgroundTasks(() => {});
  let clock = 1_000_000;
  const purge = vi.fn(options.purge ?? (async () => 0));
  const job = createOpportunisticPurge({
    purge,
    background,
    logger,
    minIntervalMs: options.minIntervalMs ?? HOUR,
    now: () => clock,
  });
  return {
    job,
    purge,
    background,
    lines,
    advance: (ms: number) => {
      clock += ms;
    },
  };
};

const events = (lines: string[]) => lines.map((line) => JSON.parse(line));

describe('createOpportunisticPurge', () => {
  it('trigger() no espera ni ejecuta la limpieza de forma síncrona: va a segundo plano', async () => {
    const { job, purge, background } = setup();

    job.trigger();

    expect(purge).not.toHaveBeenCalled();
    expect(background.pending).toBe(1);
    await background.drain();
    expect(purge).toHaveBeenCalledTimes(1);
  });

  it('como mucho una ejecución por intervalo; pasado el intervalo vuelve a ejecutarse', async () => {
    const { job, purge, background, advance } = setup();

    job.trigger();
    await background.drain();
    advance(HOUR - 1);
    job.trigger();
    await background.drain();
    expect(purge).toHaveBeenCalledTimes(1);

    advance(1);
    job.trigger();
    await background.drain();
    expect(purge).toHaveBeenCalledTimes(2);
  });

  it('nunca hay dos limpiezas a la vez', async () => {
    let release: () => void = () => {};
    const { job, purge, background, advance } = setup({
      purge: () =>
        new Promise<number>((resolve) => {
          release = () => resolve(0);
        }),
    });

    job.trigger();
    await Promise.resolve();
    await Promise.resolve();
    advance(HOUR * 5);
    job.trigger();
    expect(purge).toHaveBeenCalledTimes(1);

    release();
    await background.drain();
  });

  it('registra session_purged solo si borra algo, con el recuento', async () => {
    const quiet = setup({ purge: async () => 0 });
    quiet.job.trigger();
    await quiet.background.drain();
    expect(quiet.lines).toEqual([]);

    const busy = setup({ purge: async () => 7 });
    busy.job.trigger();
    await busy.background.drain();
    expect(events(busy.lines)).toEqual([
      expect.objectContaining({ event: 'session_purged', level: 'info', count: 7 }),
    ]);
  });

  it('un fallo se registra solo con su código (nunca el mensaje), no se propaga y no reintenta antes del intervalo', async () => {
    const failure = Object.assign(new Error('detalle-interno-con-datos'), { code: 'ECONNRESET' });
    const { job, purge, background, lines, advance } = setup({
      purge: async () => {
        throw failure;
      },
    });

    expect(() => job.trigger()).not.toThrow();
    await background.drain();

    expect(events(lines)).toEqual([
      expect.objectContaining({
        event: 'session_purge_failed',
        level: 'warn',
        errorCode: 'ECONNRESET',
      }),
    ]);
    expect(lines.join('\n')).not.toContain('detalle-interno-con-datos');

    advance(HOUR / 2);
    job.trigger();
    await background.drain();
    expect(purge).toHaveBeenCalledTimes(1);

    advance(HOUR);
    job.trigger();
    await background.drain();
    expect(purge).toHaveBeenCalledTimes(2);
  });

  it('un fallo síncrono de purge tampoco se propaga', async () => {
    const { job, background, lines } = setup({
      purge: () => {
        throw new Error('síncrono');
      },
    });

    expect(() => job.trigger()).not.toThrow();
    await background.drain();

    expect(events(lines)).toEqual([expect.objectContaining({ event: 'session_purge_failed' })]);
  });

  it('si background.run lanza, trigger() no lanza y no deja la limpieza bloqueada', async () => {
    const purge = vi.fn(async () => 0);
    let fail = true;
    const real = createBackgroundTasks(() => {});
    const job = createOpportunisticPurge({
      purge,
      background: {
        run: (task) => {
          if (fail) throw new Error('no se puede planificar');
          real.run(task);
        },
        drain: () => real.drain(),
        pending: 0,
      },
      logger: createSecurityLogger({ info: () => {}, warn: () => {} }),
      minIntervalMs: 0,
    });

    expect(() => job.trigger()).not.toThrow();
    fail = false;
    job.trigger();
    await real.drain();

    expect(purge).toHaveBeenCalledTimes(1);
  });

  it('si el logger lanza, nada se propaga', async () => {
    const background = createBackgroundTasks(() => {});
    const job = createOpportunisticPurge({
      purge: async () => 3,
      background,
      logger: {
        log: () => {
          throw new Error('el log falla');
        },
      },
    });

    expect(() => job.trigger()).not.toThrow();
    await background.drain();
  });
});
