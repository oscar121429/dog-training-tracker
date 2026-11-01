import { randomUUID } from 'node:crypto';
import { MAX_PLAN_EXERCISES, trainingPlanInputSchema } from '@dog-training/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { isPlanLimitExceeded } from './planLimit.js';

// El helper se prueba con el esquema compartido real (no con problemas inventados), para que un cambio
// en la forma en que Zod informa del máximo rompa estas pruebas.

const ids = (count: number): string[] => Array.from({ length: count }, () => randomUUID());

const SHIFTS = ['casa', 'manana', 'tarde', 'noche'];
const shifts = () => SHIFTS.map((shift) => ({ shift, enabled: true }));

const body = (exerciseIds: string[] = [], extra: Record<string, unknown> = {}) => ({
  exerciseIds,
  shifts: shifts(),
  ...extra,
});

const issuesOf = (value: unknown): readonly z.core.$ZodIssue[] => {
  const result = trainingPlanInputSchema.safeParse(value);
  return result.success ? [] : result.error.issues;
};

describe('isPlanLimitExceeded', () => {
  it('un plan válido no tiene problemas y no cuenta como límite superado', () => {
    expect(issuesOf(body(ids(MAX_PLAN_EXERCISES)))).toEqual([]);
    expect(issuesOf(body([]))).toEqual([]);
    expect(isPlanLimitExceeded([])).toBe(false);
  });

  it('más de 30 ejercicios en el plan es un límite superado', () => {
    const issues = issuesOf(body(ids(MAX_PLAN_EXERCISES + 1)));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.path).toEqual(['exerciseIds']);
    expect(isPlanLimitExceeded(issues)).toBe(true);
  });

  it.each([31, 45, 60, 120])('con %i ejercicios sigue siendo solo límite', (count) => {
    const issues = issuesOf(body(ids(count)));
    expect(issues).toHaveLength(1);
    expect(isPlanLimitExceeded(issues)).toBe(true);
  });

  it.each([
    ['un campo no permitido', body(ids(31), { userId: randomUUID() })],
    [
      'un estado que no es booleano',
      { exerciseIds: ids(31), shifts: shifts().map((s) => ({ ...s, enabled: 'si' })) },
    ],
    [
      'un turno desconocido',
      {
        exerciseIds: ids(31),
        shifts: [...shifts().slice(0, 3), { shift: 'madrugada', enabled: true }],
      },
    ],
    ['faltan turnos', { exerciseIds: ids(31), shifts: shifts().slice(0, 3) }],
  ])('el exceso junto a %s NO es solo límite (es un error de validación)', (_name, value) => {
    const issues = issuesOf(value);
    expect(issues.length).toBeGreaterThan(1);
    expect(isPlanLimitExceeded(issues)).toBe(false);
  });

  it.each([
    ['un duplicado dentro del límite', body([...ids(2), ''])],
    ['un identificador que no es UUID', body(['no-es-uuid'])],
    [
      'un ejercicio repetido',
      (() => {
        const [a = ''] = ids(1);
        return body([a, a]);
      })(),
    ],
    ['un turno repetido', { exerciseIds: [], shifts: [...shifts(), ...shifts()] }],
    ['exerciseIds que no es una lista', body([], { exerciseIds: 'texto' })],
    ['falta exerciseIds', { shifts: shifts() }],
    [
      'el formato anterior (ejercicios por turno)',
      { shifts: SHIFTS.map((shift) => ({ shift, enabled: true, exerciseIds: ids(31) })) },
    ],
    ['un cuerpo que no es un objeto', 'texto'],
  ])('%s no es un límite superado', (_name, value) => {
    const issues = issuesOf(value);
    expect(issues.length).toBeGreaterThan(0);
    expect(isPlanLimitExceeded(issues)).toBe(false);
  });

  it('un `too_big` de otro campo o de otro tamaño no cuenta', () => {
    const tooBig = (path: PropertyKey[], maximum: number): z.core.$ZodIssue =>
      ({ code: 'too_big', origin: 'array', maximum, path, message: 'x' }) as z.core.$ZodIssue;
    expect(isPlanLimitExceeded([tooBig(['exerciseIds'], 30)])).toBe(true);
    expect(isPlanLimitExceeded([tooBig(['exerciseIds'], 10)])).toBe(false);
    expect(isPlanLimitExceeded([tooBig(['shifts'], 30)])).toBe(false);
    expect(isPlanLimitExceeded([tooBig(['other'], 30)])).toBe(false);
    expect(isPlanLimitExceeded([tooBig(['items'], 30)])).toBe(false);
    // El formato anterior (una lista por turno) ya no es un límite del plan.
    expect(isPlanLimitExceeded([tooBig(['shifts', 0, 'exerciseIds'], 30)])).toBe(false);
    expect(isPlanLimitExceeded([tooBig(['exerciseIds', 0], 30)])).toBe(false);
  });

  it('un `too_big` que no es de un array, o con otro código, no cuenta', () => {
    const issue = (overrides: Record<string, unknown>): z.core.$ZodIssue =>
      ({
        code: 'too_big',
        origin: 'array',
        maximum: 30,
        path: ['exerciseIds'],
        message: 'x',
        ...overrides,
      }) as z.core.$ZodIssue;
    expect(isPlanLimitExceeded([issue({ origin: 'string' })])).toBe(false);
    expect(isPlanLimitExceeded([issue({ code: 'invalid_type' })])).toBe(false);
    expect(isPlanLimitExceeded([issue({}), issue({ code: 'custom' })])).toBe(false);
  });
});
