import type { TrainingPlanInput } from '@dog-training/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPlan, replacePlan } from './plan';

const PET_ID = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const EXERCISE_ID = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';

const EXERCISE = {
  id: EXERCISE_ID,
  scope: 'global',
  name: 'Sentado',
  category: 'obediencia',
  description: null,
  levels: [
    {
      id: '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
      difficulty: 'facil',
      instructions: 'i',
      successCriteria: 'c',
    },
  ],
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
};
const SHIFTS = ['casa', 'manana', 'tarde', 'noche'] as const;
const PLAN = {
  shifts: SHIFTS.map((shift) => ({ shift, enabled: shift !== 'tarde' })),
  items: [{ id: '9a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01', position: 0, exercise: EXERCISE }],
};
const INPUT: TrainingPlanInput = {
  exerciseIds: [EXERCISE_ID],
  shifts: SHIFTS.map((shift) => ({ shift, enabled: shift !== 'tarde' })),
};

const jsonResponse = (status: number, body?: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const errorBody = (code: string, details?: { path: string; message: string }[]) => ({
  error: { code, message: 'mensaje', ...(details ? { details } : {}) },
});

const mockFetch = (response: Response | Error) => {
  const fn = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
};
const lastCall = (fn: ReturnType<typeof mockFetch>) =>
  fn.mock.calls[0] as unknown as [string, RequestInit];

afterEach(() => vi.unstubAllGlobals());

describe('getPlan', () => {
  it('pide el plan sin CSRF ni cuerpo y devuelve el plan validado', async () => {
    const fn = mockFetch(jsonResponse(200, { plan: PLAN }));
    expect(await getPlan(PET_ID)).toEqual({ kind: 'ok', data: PLAN });
    const [path, init] = lastCall(fn);
    expect(path).toBe(`/api/pets/${PET_ID}/plan`);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('same-origin');
    expect(init.headers).toEqual({});
    expect(init.body).toBeUndefined();
  });

  it('codifica el identificador de la mascota', async () => {
    const fn = mockFetch(jsonResponse(404, errorBody('NOT_FOUND')));
    await getPlan('a/b?c');
    expect(lastCall(fn)[0]).toBe('/api/pets/a%2Fb%3Fc/plan');
  });

  it.each([
    ['un cuerpo sin plan', { cosa: 1 }],
    ['un plan con campos de más (userId)', { plan: { ...PLAN, userId: 'x' } }],
    ['un plan sin los cuatro turnos', { plan: { ...PLAN, shifts: PLAN.shifts.slice(0, 3) } }],
    ['turnos desordenados', { plan: { ...PLAN, shifts: [...PLAN.shifts].reverse() } }],
    ['un plan sin lista de ejercicios', { plan: { shifts: PLAN.shifts } }],
    [
      'el formato anterior (ejercicios dentro de cada turno)',
      { plan: { shifts: PLAN.shifts.map((s) => ({ ...s, items: [] })) } },
    ],
  ])('rechaza %s como error', async (_name, body) => {
    mockFetch(jsonResponse(200, body));
    expect(await getPlan(PET_ID)).toEqual({ kind: 'error' });
  });

  it.each([
    [401, { kind: 'unauthenticated' }],
    [404, { kind: 'not_found' }],
    [500, { kind: 'error' }],
  ])('un %s se traduce a %j', async (status, expected) => {
    mockFetch(jsonResponse(status, errorBody('X')));
    expect(await getPlan(PET_ID)).toEqual(expected);
  });

  it('un fallo de red es un error', async () => {
    mockFetch(new Error('sin red'));
    expect(await getPlan(PET_ID)).toEqual({ kind: 'error' });
  });
});

describe('replacePlan', () => {
  it('envía PUT con el CSRF y el plan como JSON, y devuelve el plan guardado', async () => {
    const fn = mockFetch(jsonResponse(200, { plan: PLAN }));
    expect(await replacePlan('csrf-1', PET_ID, INPUT)).toEqual({ kind: 'ok', data: PLAN });
    const [path, init] = lastCall(fn);
    expect(path).toBe(`/api/pets/${PET_ID}/plan`);
    expect(init.method).toBe('PUT');
    expect(init.headers).toEqual({
      'X-CSRF-Token': 'csrf-1',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(String(init.body))).toEqual(INPUT);
    expect(String(init.body)).not.toContain('userId');
  });

  it('rechaza una respuesta que no cumple el esquema', async () => {
    mockFetch(jsonResponse(200, { plan: { shifts: [], items: [] } }));
    expect(await replacePlan('csrf-1', PET_ID, INPUT)).toEqual({ kind: 'error' });
  });

  it('PLAN_LIMIT_REACHED (409) se identifica con su código', async () => {
    mockFetch(jsonResponse(409, errorBody('PLAN_LIMIT_REACHED')));
    expect(await replacePlan('csrf-1', PET_ID, INPUT)).toEqual({
      kind: 'conflict_code',
      code: 'PLAN_LIMIT_REACHED',
    });
  });

  it('otro 409 es un error genérico, no un conflicto del plan', async () => {
    mockFetch(jsonResponse(409, errorBody('SHIFT_DISABLED')));
    expect(await replacePlan('csrf-1', PET_ID, INPUT)).toEqual({ kind: 'error' });
  });

  it('un 404 (mascota o ejercicio inexistentes) es not_found', async () => {
    mockFetch(jsonResponse(404, errorBody('NOT_FOUND')));
    expect(await replacePlan('csrf-1', PET_ID, INPUT)).toEqual({ kind: 'not_found' });
  });

  it('un 400 de validación trae los errores de campo', async () => {
    mockFetch(
      jsonResponse(400, errorBody('VALIDATION_ERROR', [{ path: 'shifts', message: 'Mal' }])),
    );
    expect(await replacePlan('csrf-1', PET_ID, INPUT)).toEqual({
      kind: 'validation',
      fieldErrors: { shifts: 'Mal' },
    });
  });

  it.each([
    [401, { kind: 'unauthenticated' }],
    [403, { kind: 'unauthenticated' }],
    [500, { kind: 'error' }],
  ])('un %s se traduce a %j', async (status, expected) => {
    mockFetch(jsonResponse(status, errorBody('X')));
    expect(await replacePlan('csrf-1', PET_ID, INPUT)).toEqual(expected);
  });

  it('un fallo de red es un error', async () => {
    mockFetch(new Error('sin red'));
    expect(await replacePlan('csrf-1', PET_ID, INPUT)).toEqual({ kind: 'error' });
  });
});
