import { describe, expect, it, vi } from 'vitest';
import { createWaitUntilBackgroundTasks } from './waitUntilTasks.js';

describe('createWaitUntilBackgroundTasks', () => {
  it('ejecuta la tarea y pide a la plataforma que la espere (waitUntil con una promesa)', async () => {
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    const tasks = createWaitUntilBackgroundTasks(() => {}, waitUntil);
    let finished = false;

    tasks.run(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      finished = true;
    });

    expect(waitUntil).toHaveBeenCalledTimes(1);
    const handed = waitUntil.mock.calls[0]?.[0];
    expect(handed).toBeInstanceOf(Promise);
    // La promesa entregada a la plataforma termina cuando termina el trabajo.
    expect(finished).toBe(false);
    await handed;
    expect(finished).toBe(true);
    expect(tasks.pending).toBe(0);
  });

  it('run() no espera a la tarea ni la ejecuta de forma síncrona', async () => {
    const tasks = createWaitUntilBackgroundTasks(() => {}, vi.fn());
    const task = vi.fn(async () => {});

    tasks.run(task);

    expect(task).not.toHaveBeenCalled();
    expect(tasks.pending).toBe(1);
    await tasks.drain();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('la promesa entregada a waitUntil nunca rechaza, aunque la tarea falle', async () => {
    const onError = vi.fn();
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    const tasks = createWaitUntilBackgroundTasks(onError, waitUntil);
    const failure = new Error('fallo de la tarea');

    tasks.run(async () => {
      throw failure;
    });

    await expect(waitUntil.mock.calls[0]?.[0]).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(failure);
  });

  it('un fallo síncrono de la tarea también se captura', async () => {
    const onError = vi.fn();
    const tasks = createWaitUntilBackgroundTasks(onError, vi.fn());

    tasks.run(() => {
      throw new Error('síncrono');
    });
    await tasks.drain();

    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('si waitUntil lanza, run() no lanza, la tarea se ejecuta igualmente y se informa del error', async () => {
    const onError = vi.fn();
    const waitUntil = vi.fn(() => {
      throw new Error('sin contexto de la plataforma');
    });
    const tasks = createWaitUntilBackgroundTasks(onError, waitUntil);
    const task = vi.fn(async () => {});

    expect(() => tasks.run(task)).not.toThrow();
    await tasks.drain();

    expect(task).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('si onError también lanza, nada se propaga', async () => {
    const tasks = createWaitUntilBackgroundTasks(
      () => {
        throw new Error('el registro falla');
      },
      () => {
        throw new Error('waitUntil falla');
      },
    );

    expect(() => tasks.run(async () => {})).not.toThrow();
    await tasks.drain();
  });

  it('drain() espera a todas las tareas y pending las cuenta', async () => {
    const tasks = createWaitUntilBackgroundTasks(() => {}, vi.fn());
    const done: number[] = [];
    tasks.run(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      done.push(1);
    });
    tasks.run(async () => {
      done.push(2);
    });
    expect(tasks.pending).toBe(2);

    await tasks.drain();

    expect(done.sort()).toEqual([1, 2]);
    expect(tasks.pending).toBe(0);
  });

  it('con el waitUntil real fuera de Vercel no hace nada y no rompe (la tarea se ejecuta)', async () => {
    const tasks = createWaitUntilBackgroundTasks(() => {});
    const task = vi.fn(async () => {});

    expect(() => tasks.run(task)).not.toThrow();
    await tasks.drain();

    expect(task).toHaveBeenCalledTimes(1);
  });
});
