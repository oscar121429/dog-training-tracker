import type { TrainingLogInput } from '@dog-training/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deleteExercise, updateExercise } from './exercises';
import {
  createTrainingLog,
  deleteTrainingLog,
  getTrainingLog,
  listTrainingLogs,
  updateTrainingLog,
} from './trainingLogs';

const LOG = {
  id: '9c1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01',
  petId: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
  petName: 'Luna',
  exerciseId: '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01',
  exerciseName: 'Sentado',
  levelId: '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
  difficulty: 'facil',
  shift: null,
  trainedOn: '2026-10-28',
  score: 0,
  notes: null,
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
};
const INPUT: TrainingLogInput = {
  petId: LOG.petId,
  levelId: LOG.levelId,
  trainedOn: '2026-10-28',
  score: 0,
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
  it.each(['casa', 'manana', 'tarde', 'noche'] as const)(
    'filtra por el turno «%s» en la consulta',
    async (shift) => {
      const fn = mockFetch(jsonResponse(200, { trainingLogs: [], nextCursor: null }));
      await listTrainingLogs({ shift });
      expect(lastCall(fn)[0]).toBe(`/api/training-logs?shift=${shift}`);
    },
  );

  it('combina el turno con los demás filtros y sin turno no lo envía', async () => {
    const fn = mockFetch(jsonResponse(200, { trainingLogs: [], nextCursor: null }));
    await listTrainingLogs({ petId: LOG.petId, shift: 'noche', from: '2026-10-01', limit: 20 });
    const query = new URLSearchParams(lastCall(fn)[0].split('?')[1]);
    expect(Object.fromEntries(query)).toEqual({
      petId: LOG.petId,
      shift: 'noche',
      from: '2026-10-01',
      limit: '20',
    });
    const other = mockFetch(jsonResponse(200, { trainingLogs: [], nextCursor: null }));
    await listTrainingLogs({ petId: LOG.petId });
    expect(lastCall(other)[0]).not.toContain('shift');
  });

  it('acepta registros con turno y sin turno en la respuesta', async () => {
    mockFetch(
      jsonResponse(200, {
        trainingLogs: [LOG, { ...LOG, id: '9c1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b02', shift: 'tarde' }],
        nextCursor: null,
      }),
    );
    const outcome = await listTrainingLogs();
    expect(outcome.kind === 'ok' && outcome.data.trainingLogs.map((l) => l.shift)).toEqual([
      null,
      'tarde',
    ]);
  });

  it('lista sin filtros ni CSRF', async () => {
    const fn = mockFetch(jsonResponse(200, { trainingLogs: [LOG], nextCursor: null }));
    expect(await listTrainingLogs()).toEqual({
      kind: 'ok',
      data: { trainingLogs: [LOG], nextCursor: null },
    });
    const [path, init] = lastCall(fn);
    expect(path).toBe('/api/training-logs');
    expect(init.method).toBe('GET');
    expect(init.headers).toEqual({});
  });

  it('envía solo los filtros con valor, codificados, y nunca un userId', async () => {
    const fn = mockFetch(jsonResponse(200, { trainingLogs: [], nextCursor: 'abc' }));
    await listTrainingLogs({
      petId: LOG.petId,
      exerciseId: '',
      from: '2026-10-01',
      cursor: 'a+b/c=',
      limit: 20,
    });
    const [path] = lastCall(fn);
    const url = new URL(path, 'http://localhost');
    expect(url.pathname).toBe('/api/training-logs');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      petId: LOG.petId,
      from: '2026-10-01',
      cursor: 'a+b/c=',
      limit: '20',
    });
  });

  it('rechaza cuerpos que no cumplen el esquema (p. ej. con el propietario)', async () => {
    mockFetch(jsonResponse(200, { trainingLog: { ...LOG, userId: 'x' } }));
    expect(await getTrainingLog(LOG.id)).toEqual({ kind: 'error' });
  });

  it('acepta registros con turno y sin turno (shift null) y rechaza un turno inválido', async () => {
    mockFetch(jsonResponse(200, { trainingLog: { ...LOG, shift: 'tarde' } }));
    expect(await getTrainingLog(LOG.id)).toMatchObject({ kind: 'ok', data: { shift: 'tarde' } });
    mockFetch(jsonResponse(200, { trainingLog: LOG }));
    expect(await getTrainingLog(LOG.id)).toMatchObject({ kind: 'ok', data: { shift: null } });
    mockFetch(jsonResponse(200, { trainingLog: { ...LOG, shift: 'madrugada' } }));
    expect(await getTrainingLog(LOG.id)).toEqual({ kind: 'error' });
    // Una respuesta sin el campo shift ya no es válida: el servidor siempre lo envía.
    const withoutShift: Record<string, unknown> = { ...LOG };
    delete withoutShift.shift;
    mockFetch(jsonResponse(200, { trainingLog: withoutShift }));
    expect(await getTrainingLog(LOG.id)).toEqual({ kind: 'error' });
  });

  it('codifica el identificador y distingue 404 y 401', async () => {
    const fn = mockFetch(jsonResponse(404, errorBody('NOT_FOUND')));
    expect(await getTrainingLog('a/b?c')).toEqual({ kind: 'not_found' });
    expect(lastCall(fn)[0]).toBe('/api/training-logs/a%2Fb%3Fc');
    mockFetch(jsonResponse(401, errorBody('UNAUTHENTICATED')));
    expect(await getTrainingLog(LOG.id)).toEqual({ kind: 'unauthenticated' });
  });
});

describe('escritura', () => {
  it('crea con POST, token CSRF y cuerpo JSON', async () => {
    const fn = mockFetch(jsonResponse(201, { trainingLog: LOG }));
    expect(await createTrainingLog('csrf-1', INPUT)).toEqual({ kind: 'ok', data: LOG });
    const [path, init] = lastCall(fn);
    expect(path).toBe('/api/training-logs');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'X-CSRF-Token': 'csrf-1', 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body as string)).toEqual(INPUT);
  });

  it('edita con PUT y elimina con DELETE (204 sin cuerpo)', async () => {
    const put = mockFetch(jsonResponse(200, { trainingLog: LOG }));
    await updateTrainingLog('csrf-1', LOG.id, INPUT);
    expect(lastCall(put)[1].method).toBe('PUT');

    const del = mockFetch(new Response(null, { status: 204 }));
    expect(await deleteTrainingLog('csrf-1', LOG.id)).toEqual({ kind: 'ok', data: null });
    expect(lastCall(del)[1].method).toBe('DELETE');
  });

  it('traduce el 400 de validación a errores de campo', async () => {
    mockFetch(
      jsonResponse(
        400,
        errorBody('VALIDATION_ERROR', [{ path: 'trainedOn', message: 'La fecha no es válida' }]),
      ),
    );
    expect(await createTrainingLog('csrf-1', INPUT)).toEqual({
      kind: 'validation',
      fieldErrors: { trainedOn: 'La fecha no es válida' },
    });
  });

  it('un 403 (CSRF u Origin) vuelve a comprobar la sesión; un fallo de red es un error', async () => {
    mockFetch(jsonResponse(403, errorBody('CSRF_INVALID')));
    expect(await deleteTrainingLog('csrf-1', LOG.id)).toEqual({ kind: 'unauthenticated' });
    mockFetch(new Error('sin red'));
    expect(await deleteTrainingLog('csrf-1', LOG.id)).toEqual({ kind: 'error' });
  });

  it('un 409 sin significado conocido para este recurso es un error, no un conflicto', async () => {
    mockFetch(jsonResponse(409, errorBody('EXERCISE_IN_USE')));
    expect(await deleteTrainingLog('csrf-1', LOG.id)).toEqual({ kind: 'error' });
  });
});

describe('409 EXERCISE_IN_USE en el catálogo de ejercicios', () => {
  it('al eliminar o editar se traduce a un conflicto', async () => {
    mockFetch(jsonResponse(409, errorBody('EXERCISE_IN_USE')));
    expect(await deleteExercise('csrf-1', LOG.exerciseId)).toEqual({ kind: 'conflict' });
    mockFetch(jsonResponse(409, errorBody('EXERCISE_IN_USE')));
    expect(
      await updateExercise('csrf-1', LOG.exerciseId, {
        name: 'x',
        category: 'correa',
        levels: [{ difficulty: 'facil', instructions: 'i', successCriteria: 'c' }],
      }),
    ).toEqual({ kind: 'conflict' });
  });

  it('el límite de ejercicios (409) sigue siendo «limit»', async () => {
    mockFetch(jsonResponse(409, errorBody('EXERCISE_LIMIT_REACHED')));
    expect(await deleteExercise('csrf-1', LOG.exerciseId)).toEqual({ kind: 'limit' });
  });
});
