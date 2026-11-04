import type { TrainingDayScoreInput } from '@dog-training/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDay, removeScore, scoreExercise } from './day';

const PET_ID = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const EXERCISE_ID = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const LEVEL_ID = '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const DATE = '2026-10-30';

const EXERCISE = {
  id: EXERCISE_ID,
  scope: 'global',
  name: 'Sentado',
  category: 'obediencia',
  description: null,
  levels: [{ id: LEVEL_ID, difficulty: 'facil', instructions: 'i', successCriteria: 'c' }],
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
};
const LOG = {
  id: '9c1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01',
  petId: PET_ID,
  petName: 'Luna',
  exerciseId: EXERCISE_ID,
  exerciseName: 'Sentado',
  levelId: LEVEL_ID,
  difficulty: 'facil',
  shift: 'manana',
  trainedOn: DATE,
  score: 3,
  notes: null,
  createdAt: '2026-10-30T10:00:00.000Z',
  updatedAt: '2026-10-30T10:00:00.000Z',
};
const SHIFTS = ['casa', 'manana', 'tarde', 'noche'] as const;
const DAY = {
  date: DATE,
  shifts: SHIFTS.map((shift) => ({
    shift,
    enabled: true,
    entries:
      shift === 'manana'
        ? [{ exercise: EXERCISE, planned: true, suggestedLevelId: LEVEL_ID, log: LOG }]
        : [],
  })),
  legacyLogs: [{ ...LOG, id: '9c1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b02', shift: null }],
};

const PARAMS = { petId: PET_ID, date: DATE, shift: 'manana', exerciseId: EXERCISE_ID } as const;
const INPUT: TrainingDayScoreInput = { levelId: LEVEL_ID, score: 3, notes: 'Bien' };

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

describe('getDay', () => {
  it('pide la vista del día con la fecha en la consulta, sin CSRF ni cuerpo', async () => {
    const fn = mockFetch(jsonResponse(200, { day: DAY }));
    expect(await getDay(PET_ID, DATE)).toEqual({ kind: 'ok', data: DAY });
    const [path, init] = lastCall(fn);
    expect(path).toBe(`/api/pets/${PET_ID}/day?date=2026-10-30`);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('same-origin');
    expect(init.headers).toEqual({});
    expect(init.body).toBeUndefined();
  });

  it('sin fecha no añade la consulta (el servidor usa hoy en Madrid)', async () => {
    const fn = mockFetch(jsonResponse(200, { day: DAY }));
    await getDay(PET_ID);
    expect(lastCall(fn)[0]).toBe(`/api/pets/${PET_ID}/day`);
  });

  it('codifica el identificador y la fecha', async () => {
    const fn = mockFetch(jsonResponse(404, errorBody('NOT_FOUND')));
    await getDay('a/b?c', '2026-10-30&x=1');
    expect(lastCall(fn)[0]).toBe('/api/pets/a%2Fb%3Fc/day?date=2026-10-30%26x%3D1');
  });

  it.each([
    ['un cuerpo sin día', { cosa: 1 }],
    ['un registro sin turno en un turno', { day: { ...DAY, shifts: [] } }],
    [
      'un registro de otro turno dentro de un turno',
      {
        day: {
          ...DAY,
          shifts: DAY.shifts.map((s) =>
            s.shift === 'manana'
              ? { ...s, entries: [{ ...s.entries[0], log: { ...LOG, shift: 'noche' } }] }
              : s,
          ),
        },
      },
    ],
    ['un día con campos de más', { day: { ...DAY, userId: 'x' } }],
  ])('rechaza %s como error', async (_name, body) => {
    mockFetch(jsonResponse(200, body));
    expect(await getDay(PET_ID, DATE)).toEqual({ kind: 'error' });
  });

  it.each([
    [400, errorBody('VALIDATION_ERROR', [{ path: 'date', message: 'Mal' }]), 'validation'],
    [401, errorBody('UNAUTHENTICATED'), 'unauthenticated'],
    [404, errorBody('NOT_FOUND'), 'not_found'],
    [500, errorBody('INTERNAL_ERROR'), 'error'],
  ])('un %s se traduce a %s', async (status, body, kind) => {
    mockFetch(jsonResponse(status, body));
    expect((await getDay(PET_ID, DATE)).kind).toBe(kind);
  });

  it('un fallo de red es un error', async () => {
    mockFetch(new Error('sin red'));
    expect(await getDay(PET_ID, DATE)).toEqual({ kind: 'error' });
  });
});

describe('scoreExercise', () => {
  it('envía PUT a la ruta con fecha, turno y ejercicio, con CSRF, y devuelve el registro', async () => {
    const fn = mockFetch(jsonResponse(200, { trainingLog: LOG }));
    expect(await scoreExercise('csrf-1', PARAMS, INPUT)).toEqual({ kind: 'ok', data: LOG });
    const [path, init] = lastCall(fn);
    expect(path).toBe(`/api/pets/${PET_ID}/day/2026-10-30/shifts/manana/exercises/${EXERCISE_ID}`);
    expect(init.method).toBe('PUT');
    expect(init.headers).toEqual({
      'X-CSRF-Token': 'csrf-1',
      'Content-Type': 'application/json',
    });
    // Solo nivel, puntuación y observaciones: nada de userId, petId, shift ni exerciseId.
    expect(JSON.parse(String(init.body))).toEqual(INPUT);
  });

  it('codifica los segmentos de la ruta', async () => {
    const fn = mockFetch(jsonResponse(404, errorBody('NOT_FOUND')));
    await scoreExercise('csrf-1', { ...PARAMS, petId: 'a/b', exerciseId: 'c?d' }, INPUT);
    expect(lastCall(fn)[0]).toBe('/api/pets/a%2Fb/day/2026-10-30/shifts/manana/exercises/c%3Fd');
  });

  it('una puntuación de 0 se envía tal cual', async () => {
    const fn = mockFetch(jsonResponse(200, { trainingLog: { ...LOG, score: 0 } }));
    await scoreExercise('csrf-1', PARAMS, { levelId: LEVEL_ID, score: 0 });
    expect(JSON.parse(String(lastCall(fn)[1].body))).toEqual({ levelId: LEVEL_ID, score: 0 });
  });

  it.each([
    ['sin registro', { cosa: 1 }],
    ['un registro sin turno (shift null)', { trainingLog: { ...LOG, shift: null } }],
    ['un registro con campos de más', { trainingLog: { ...LOG, userId: 'x' } }],
    ['una puntuación fuera de 0 a 4', { trainingLog: { ...LOG, score: 7 } }],
  ])('rechaza %s como error', async (_name, body) => {
    mockFetch(jsonResponse(200, body));
    expect(await scoreExercise('csrf-1', PARAMS, INPUT)).toEqual({ kind: 'error' });
  });

  it.each(['SHIFT_DISABLED', 'EXERCISE_NOT_IN_PLAN'])(
    'el 409 %s se identifica con su código',
    async (code) => {
      mockFetch(jsonResponse(409, errorBody(code)));
      expect(await scoreExercise('csrf-1', PARAMS, INPUT)).toEqual({
        kind: 'conflict_code',
        code,
      });
    },
  );

  it('otro 409 (p. ej. PLAN_LIMIT_REACHED) es un error genérico', async () => {
    mockFetch(jsonResponse(409, errorBody('PLAN_LIMIT_REACHED')));
    expect(await scoreExercise('csrf-1', PARAMS, INPUT)).toEqual({ kind: 'error' });
  });

  it('los errores de fecha y de nivel (400) llegan por campo', async () => {
    mockFetch(
      jsonResponse(
        400,
        errorBody('VALIDATION_ERROR', [
          { path: 'date', message: 'La fecha no puede ser futura' },
          { path: 'levelId', message: 'El nivel debe ser del ejercicio indicado' },
        ]),
      ),
    );
    expect(await scoreExercise('csrf-1', PARAMS, INPUT)).toEqual({
      kind: 'validation',
      fieldErrors: {
        date: 'La fecha no puede ser futura',
        levelId: 'El nivel debe ser del ejercicio indicado',
      },
    });
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'unauthenticated'],
    [404, 'not_found'],
    [500, 'error'],
  ])('un %s se traduce a %s', async (status, kind) => {
    mockFetch(jsonResponse(status, errorBody('X')));
    expect(await scoreExercise('csrf-1', PARAMS, INPUT)).toEqual({ kind });
  });

  it('un fallo de red es un error', async () => {
    mockFetch(new Error('sin red'));
    expect(await scoreExercise('csrf-1', PARAMS, INPUT)).toEqual({ kind: 'error' });
  });
});

describe('removeScore', () => {
  it('envía DELETE a la ruta con fecha, turno y ejercicio, con CSRF y sin cuerpo', async () => {
    const fn = mockFetch(jsonResponse(204));
    expect(await removeScore('csrf-1', PARAMS)).toEqual({ kind: 'ok', data: null });
    const [path, init] = lastCall(fn);
    expect(path).toBe(`/api/pets/${PET_ID}/day/2026-10-30/shifts/manana/exercises/${EXERCISE_ID}`);
    expect(init.method).toBe('DELETE');
    expect(init.headers).toEqual({ 'X-CSRF-Token': 'csrf-1' });
    expect(init.body).toBeUndefined();
  });

  it('no usa la ruta del borrado general del Historial', async () => {
    const fn = mockFetch(jsonResponse(204));
    await removeScore('csrf-1', PARAMS);
    expect(lastCall(fn)[0]).not.toContain('/api/training-logs');
  });

  it('codifica los segmentos de la ruta', async () => {
    const fn = mockFetch(jsonResponse(404, errorBody('NOT_FOUND')));
    await removeScore('csrf-1', { ...PARAMS, petId: 'a/b', exerciseId: 'c?d' });
    expect(lastCall(fn)[0]).toBe('/api/pets/a%2Fb/day/2026-10-30/shifts/manana/exercises/c%3Fd');
  });

  it.each(['SHIFT_DISABLED', 'EXERCISE_NOT_IN_PLAN'])(
    'el 409 %s se identifica con su código',
    async (code) => {
      mockFetch(jsonResponse(409, errorBody(code)));
      expect(await removeScore('csrf-1', PARAMS)).toEqual({ kind: 'conflict_code', code });
    },
  );

  it('otro 409 es un error genérico', async () => {
    mockFetch(jsonResponse(409, errorBody('PLAN_LIMIT_REACHED')));
    expect(await removeScore('csrf-1', PARAMS)).toEqual({ kind: 'error' });
  });

  it('un 400 de fecha llega por campo', async () => {
    mockFetch(
      jsonResponse(
        400,
        errorBody('VALIDATION_ERROR', [
          { path: 'date', message: 'La fecha no puede ser anterior a 30 días' },
        ]),
      ),
    );
    expect(await removeScore('csrf-1', PARAMS)).toEqual({
      kind: 'validation',
      fieldErrors: { date: 'La fecha no puede ser anterior a 30 días' },
    });
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'unauthenticated'],
    [404, 'not_found'],
    [500, 'error'],
  ])('un %s se traduce a %s', async (status, kind) => {
    mockFetch(jsonResponse(status, errorBody('X')));
    expect(await removeScore('csrf-1', PARAMS)).toEqual({ kind });
  });

  it('un fallo de red es un error', async () => {
    mockFetch(new Error('sin red'));
    expect(await removeScore('csrf-1', PARAMS)).toEqual({ kind: 'error' });
  });
});
