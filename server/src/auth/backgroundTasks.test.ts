import { describe, expect, it, vi } from 'vitest';
import { createBackgroundTasks } from './backgroundTasks.js';

describe('createBackgroundTasks', () => {
  it('run() no espera a la tarea ni ejecuta nada de forma síncrona', async () => {
    const tasks = createBackgroundTasks(() => {});
    const task = vi.fn(async () => {});

    tasks.run(task);

    expect(task).not.toHaveBeenCalled();
    expect(tasks.pending).toBe(1);
    await tasks.drain();
    expect(task).toHaveBeenCalledTimes(1);
    expect(tasks.pending).toBe(0);
  });

  it('drain() espera a una tarea lenta', async () => {
    const tasks = createBackgroundTasks(() => {});
    let finished = false;
    tasks.run(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      finished = true;
    });

    await tasks.drain();

    expect(finished).toBe(true);
  });

  it('drain() también espera a las tareas lanzadas mientras tanto', async () => {
    const tasks = createBackgroundTasks(() => {});
    const order: string[] = [];
    tasks.run(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      order.push('primera');
      tasks.run(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        order.push('segunda');
      });
    });

    await tasks.drain();

    expect(order).toEqual(['primera', 'segunda']);
    expect(tasks.pending).toBe(0);
  });

  it('un fallo asíncrono se entrega a onError y no se propaga', async () => {
    const onError = vi.fn();
    const tasks = createBackgroundTasks(onError);
    const failure = new Error('fallo');

    tasks.run(async () => {
      throw failure;
    });
    await tasks.drain();

    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    expect(tasks.pending).toBe(0);
  });

  it('un fallo SÍNCRONO de la tarea también se captura y la tarea no queda pendiente para siempre', async () => {
    const onError = vi.fn();
    const tasks = createBackgroundTasks(onError);

    expect(() =>
      tasks.run(() => {
        throw new Error('fallo síncrono');
      }),
    ).not.toThrow();
    await tasks.drain();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(tasks.pending).toBe(0);
  });

  it('si onError también falla, no hay rechazos sin capturar', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const tasks = createBackgroundTasks(() => {
        throw new Error('el registro también falla');
      });
      tasks.run(async () => {
        throw new Error('fallo');
      });
      await tasks.drain();
      await new Promise((resolve) => setTimeout(resolve, 10));
    } finally {
      process.off('unhandledRejection', unhandled);
    }

    expect(unhandled).not.toHaveBeenCalled();
  });

  it('drain() sin tareas termina de inmediato', async () => {
    await expect(createBackgroundTasks(() => {}).drain()).resolves.toBeUndefined();
  });

  it('las tareas se ejecutan de forma independiente: el fallo de una no afecta a otra', async () => {
    const tasks = createBackgroundTasks(() => {});
    const second = vi.fn(async () => {});

    tasks.run(async () => {
      throw new Error('fallo');
    });
    tasks.run(second);
    await tasks.drain();

    expect(second).toHaveBeenCalledTimes(1);
  });
});
