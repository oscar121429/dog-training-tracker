import { randomUUID } from 'node:crypto';
import { MAX_PLAN_EXERCISES_PER_SHIFT, trainingPlanInputSchema } from '@dog-training/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { isPlanLimitExceeded } from './planLimit.js';

// El helper se prueba con el esquema compartido real (no con problemas inventados), para que un cambio
// en la forma en que Zod informa del máximo rompa estas pruebas.

const ids = (count: number): string[] => Array.from({ length: count }, () => randomUUID());

const body = (
  lists: Partial<Record<string, string[]>> = {},
  extra: Record<string, unknown> = {},
) => ({
  shifts: ['casa', 'manana', 'tarde', 'noche'].map((shift) => ({
    shift,
    enabled: true,
    exerciseIds: lists[shift] ?? [],
  })),
  ...extra,
});

const issuesOf = (value: unknown): readonly z.core.$ZodIssue[] => {
  const result = trainingPlanInputSchema.safeParse(value);
  return result.success ? [] : result.error.issues;
};

describe('isPlanLimitExceeded', () => {
  it('un plan válido no tiene problemas y no cuenta como límite superado', () => {
    expect(issuesOf(body({ casa: ids(MAX_PLAN_EXERCISES_PER_SHIFT) }))).toEqual([]);
    expect(isPlanLimitExceeded([])).toBe(false);
  });

  it('un turno con más de 30 ejercicios es un límite superado', () => {
    const issues = issuesOf(body({ tarde: ids(MAX_PLAN_EXERCISES_PER_SHIFT + 1) }));
    expect(issues).toHaveLength(1);
    expect(isPlanLimitExceeded(issues)).toBe(true);
  });

  it('varios turnos por encima del máximo siguen siendo solo límite', () => {
    const issues = issuesOf(body({ casa: ids(31), noche: ids(45) }));
    expect(issues.length).toBeGreaterThanOrEqual(2);
    expect(isPlanLimitExceeded(issues)).toBe(true);
  });

  it.each([
    ['un campo no permitido', body({ casa: ids(31) }, { userId: randomUUID() })],
    [
      'un estado que no es booleano',
      {
        shifts: [
          { shift: 'casa', enabled: true, exerciseIds: ids(31) },
          { shift: 'manana', enabled: 'si', exerciseIds: [] },
          { shift: 'tarde', enabled: true, exerciseIds: [] },
          { shift: 'noche', enabled: true, exerciseIds: [] },
        ],
      },
    ],
    [
      'un turno desconocido',
      {
        shifts: [
          { shift: 'casa', enabled: true, exerciseIds: ids(31) },
          { shift: 'madrugada', enabled: true, exerciseIds: [] },
          { shift: 'tarde', enabled: true, exerciseIds: [] },
          { shift: 'noche', enabled: true, exerciseIds: [] },
        ],
      },
    ],
  ])('el exceso junto a %s NO es solo límite (es un error de validación)', (_name, value) => {
    const issues = issuesOf(value);
    expect(issues.length).toBeGreaterThan(1);
    expect(isPlanLimitExceeded(issues)).toBe(false);
  });

  it.each([
    ['un duplicado dentro del límite', body({ casa: [...ids(2), ''] })],
    ['un identificador que no es UUID', body({ casa: ['no-es-uuid'] })],
    ['un turno repetido', { shifts: [...body().shifts, ...body().shifts] }],
    ['un cuerpo que no es un objeto', 'texto'],
  ])('%s no es un límite superado', (_name, value) => {
    const issues = issuesOf(value);
    expect(issues.length).toBeGreaterThan(0);
    expect(isPlanLimitExceeded(issues)).toBe(false);
  });

  it('un `too_big` de otro campo o de otro tamaño no cuenta', () => {
    const tooBig = (path: PropertyKey[], maximum: number): z.core.$ZodIssue =>
      ({ code: 'too_big', origin: 'array', maximum, path, message: 'x' }) as z.core.$ZodIssue;
    expect(isPlanLimitExceeded([tooBig(['shifts', 0, 'exerciseIds'], 30)])).toBe(true);
    expect(isPlanLimitExceeded([tooBig(['shifts', 0, 'exerciseIds'], 10)])).toBe(false);
    expect(isPlanLimitExceeded([tooBig(['shifts'], 30)])).toBe(false);
    expect(isPlanLimitExceeded([tooBig(['shifts', 0, 'other'], 30)])).toBe(false);
    expect(isPlanLimitExceeded([tooBig(['items', 0, 'exerciseIds'], 30)])).toBe(false);
    expect(isPlanLimitExceeded([tooBig(['shifts', '0', 'exerciseIds'], 30)])).toBe(false);
  });
});
