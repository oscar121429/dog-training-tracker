import { afterAll, describe, expect, it, vi } from 'vitest';

// Cuenta las llamadas `Function('')` / `new Function('')`: es la sonda con la que Zod comprueba si
// puede compilar validadores (y la que una CSP sin `unsafe-eval` registra como violación). Se instala
// ANTES de cargar Zod (vi.hoisted se ejecuta antes que los imports).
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

// Este archivo importa la inicialización ANTES de construir ningún esquema, como hace el cliente.
import './jitless.js';
import { z } from 'zod';

afterAll(() => {
  globalThis.Function = probe.original;
});

describe('@dog-training/shared/jitless', () => {
  it('activa jitless en la configuración global de Zod', () => {
    expect(z.core.globalConfig.jitless).toBe(true);
  });

  it('Zod no ejecuta la sonda Function("") (no hay violación de CSP) al construir esquemas', () => {
    const schema = z.strictObject({ name: z.string().min(1), score: z.int().min(0).max(4) });

    expect(schema.parse({ name: 'Luna', score: 3 })).toEqual({ name: 'Luna', score: 3 });
    expect(probe.calls).toBe(0);
  });

  it('los esquemas siguen validando igual: rechazan lo inválido y los campos desconocidos', () => {
    const schema = z.strictObject({ name: z.string().min(1), score: z.int().min(0).max(4) });

    expect(schema.safeParse({ name: '', score: 3 }).success).toBe(false);
    expect(schema.safeParse({ name: 'Luna', score: 5 }).success).toBe(false);
    expect(schema.safeParse({ name: 'Luna', score: 3, extra: 1 }).success).toBe(false);
  });
});
