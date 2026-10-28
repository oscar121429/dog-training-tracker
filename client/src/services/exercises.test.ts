import type { ExerciseInput } from '@dog-training/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createExercise,
  deleteExercise,
  getExercise,
  listExercises,
  updateExercise,
} from './exercises';

const EXERCISE = {
  id: '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b02',
  scope: 'custom',
  name: 'Giro propio',
  category: 'correa',
  description: null,
  levels: [
    {
      id: '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b21',
      difficulty: 'facil',
      instructions: 'i',
      successCriteria: 'c',
    },
  ],
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
};
const INPUT: ExerciseInput = {
  name: 'Giro propio',
  category: 'correa',
  levels: [{ difficulty: 'facil', instructions: 'i', successCriteria: 'c' }],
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

describe('lectura', () => {
  it('lista los ejercicios sin CSRF ni cuerpo', async () => {
    const fn = mockFetch(jsonResponse(200, { exercises: [EXERCISE] }));
    expect(await listExercises()).toEqual({ kind: 'ok', data: [EXERCISE] });
    const [path, init] = lastCall(fn);
    expect(path).toBe('/api/exercises');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('same-origin');
    expect(init.headers).toEqual({});
    expect(init.body).toBeUndefined();
  });

  it('codifica el identificador y rechaza cuerpos que no cumplen el esquema', async () => {
    const fn = mockFetch(jsonResponse(200, { exercise: { ...EXERCISE, userId: 'x' } }));
    expect(await getExercise('a/b?c')).toEqual({ kind: 'error' });
    expect(lastCall(fn)[0]).toBe('/api/exercises/a%2Fb%3Fc');
  });
});

describe('traducción de errores', () => {
  it.each([
    [401, errorBody('UNAUTHENTICATED'), { kind: 'unauthenticated' }],
    [403, errorBody('CSRF_INVALID'), { kind: 'unauthenticated' }],
    [404, errorBody('NOT_FOUND'), { kind: 'not_found' }],
    [409, errorBody('EXERCISE_LIMIT_REACHED'), { kind: 'limit' }],
    // El límite de mascotas no es el de ejercicios.
    [409, errorBody('PET_LIMIT_REACHED'), { kind: 'error' }],
    [500, errorBody('INTERNAL_ERROR'), { kind: 'error' }],
  ])('%i %j', async (status, body, expected) => {
    mockFetch(jsonResponse(status, body));
    expect(await createExercise('csrf', INPUT)).toEqual(expected);
  });

  it('400 de validación devuelve los errores por campo, incluidos los de los niveles', async () => {
    mockFetch(
      jsonResponse(
        400,
        errorBody('VALIDATION_ERROR', [
          { path: 'name', message: 'El nombre es obligatorio' },
          { path: 'levels.0.instructions', message: 'Las instrucciones son obligatorias' },
        ]),
      ),
    );
    expect(await createExercise('csrf', INPUT)).toEqual({
      kind: 'validation',
      fieldErrors: {
        name: 'El nombre es obligatorio',
        'levels.0.instructions': 'Las instrucciones son obligatorias',
      },
    });
  });

  it('un fallo de red es un error', async () => {
    mockFetch(new Error('sin red'));
    expect(await listExercises()).toEqual({ kind: 'error' });
  });
});

describe('escrituras', () => {
  it('createExercise envía JSON, cookies y X-CSRF-Token, sin propietario', async () => {
    const fn = mockFetch(jsonResponse(201, { exercise: EXERCISE }));
    expect(await createExercise('csrf-123', INPUT)).toEqual({ kind: 'ok', data: EXERCISE });
    const [path, init] = lastCall(fn);
    expect(path).toBe('/api/exercises');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.headers).toEqual({
      'X-CSRF-Token': 'csrf-123',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(init.body as string)).toEqual(INPUT);
  });

  it('updateExercise usa PUT y deleteExercise usa DELETE con CSRF y acepta 204', async () => {
    const put = mockFetch(jsonResponse(200, { exercise: EXERCISE }));
    await updateExercise('csrf-123', EXERCISE.id, INPUT);
    expect(lastCall(put)[0]).toBe(`/api/exercises/${EXERCISE.id}`);
    expect(lastCall(put)[1].method).toBe('PUT');

    const del = mockFetch(new Response(null, { status: 204 }));
    expect(await deleteExercise('csrf-123', EXERCISE.id)).toEqual({ kind: 'ok', data: null });
    expect(lastCall(del)[1].method).toBe('DELETE');
    expect(lastCall(del)[1].headers).toEqual({ 'X-CSRF-Token': 'csrf-123' });
    expect(lastCall(del)[1].body).toBeUndefined();
  });
});
