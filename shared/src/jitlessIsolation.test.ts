import { afterAll, describe, expect, it, vi } from 'vitest';

// Cuenta las llamadas `Function('')` (la sonda de Zod). Se instala antes de cargar Zod.
const probe = vi.hoisted(() => {
  const original = globalThis.Function;
  const state = { calls: 0, original };
  const isProbe = (args: unknown[]) => args.length === 1 && args[0] === '';
  globalThis.Function = new Proxy(original, {
    construct(target, args, newTarget) {
      if (isProbe(args)) state.calls += 1;
      return Reflect.construct(target, args, newTarget);
    },
    apply(target, thisArg, args) {
      if (isProbe(args)) state.calls += 1;
      return Reflect.apply(target, thisArg, args);
    },
  });
  return state;
});

// Solo el índice del paquete (lo que importa el servidor): NO debe activar jitless.
import { z } from 'zod';
import { trainingLogInputSchema } from './index.js';

afterAll(() => {
  globalThis.Function = probe.original;
});

describe('índice de @dog-training/shared (lo que usa el servidor)', () => {
  it('no activa jitless: el servidor conserva la compilación JIT de Zod', () => {
    expect(z.core.globalConfig.jitless).not.toBe(true);
    expect(trainingLogInputSchema).toBeDefined();
  });

  it('sin jitless Zod sí ejecuta la sonda Function("") (el test anterior detecta la diferencia)', () => {
    expect(probe.calls).toBeGreaterThan(0);
  });
});
