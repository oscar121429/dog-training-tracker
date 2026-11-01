import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiCall } from './api';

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

const parseAny = (body: unknown) => body;

afterEach(() => vi.unstubAllGlobals());

describe('apiCall: resultados que ya existían', () => {
  it('200 es ok con los datos que devuelve parse; un cuerpo que parse rechaza es error', async () => {
    mockFetch(jsonResponse(200, { a: 1 }));
    expect(await apiCall('GET', '/x', { parse: parseAny })).toEqual({
      kind: 'ok',
      data: { a: 1 },
    });
    mockFetch(jsonResponse(200, { a: 1 }));
    expect(await apiCall('GET', '/x', { parse: () => undefined })).toEqual({ kind: 'error' });
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'unauthenticated'],
    [404, 'not_found'],
    [500, 'error'],
  ])('%s se traduce a %s', async (status, kind) => {
    mockFetch(jsonResponse(status, errorBody('X')));
    expect(await apiCall('GET', '/x', { parse: parseAny })).toEqual({ kind });
  });

  it('un 400 de validación trae los errores de campo; uno con otro código es error', async () => {
    mockFetch(jsonResponse(400, errorBody('VALIDATION_ERROR', [{ path: 'date', message: 'Mal' }])));
    expect(await apiCall('PUT', '/x', { parse: parseAny })).toEqual({
      kind: 'validation',
      fieldErrors: { date: 'Mal' },
    });
    mockFetch(jsonResponse(400, errorBody('INVALID_JSON')));
    expect(await apiCall('PUT', '/x', { parse: parseAny })).toEqual({ kind: 'error' });
  });

  it('un fallo de red es error', async () => {
    mockFetch(new Error('sin red'));
    expect(await apiCall('GET', '/x', { parse: parseAny })).toEqual({ kind: 'error' });
  });

  it('envía el token CSRF y el cuerpo JSON solo cuando se indican', async () => {
    const fn = mockFetch(jsonResponse(200, {}));
    await apiCall('PUT', '/x', { csrfToken: 'csrf-1', body: { a: 1 }, parse: parseAny });
    const [, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toEqual({ 'X-CSRF-Token': 'csrf-1', 'Content-Type': 'application/json' });
    expect(init.body).toBe('{"a":1}');
  });

  it('limitCode y conflictCode siguen dando limit y conflict, sin código', async () => {
    mockFetch(jsonResponse(409, errorBody('LIMITE')));
    expect(await apiCall('POST', '/x', { limitCode: 'LIMITE', parse: parseAny })).toEqual({
      kind: 'limit',
    });
    mockFetch(jsonResponse(409, errorBody('EN_USO')));
    expect(await apiCall('DELETE', '/x', { conflictCode: 'EN_USO', parse: parseAny })).toEqual({
      kind: 'conflict',
    });
  });

  it('un 409 sin significado conocido es un error genérico', async () => {
    mockFetch(jsonResponse(409, errorBody('OTRO')));
    expect(await apiCall('POST', '/x', { limitCode: 'LIMITE', parse: parseAny })).toEqual({
      kind: 'error',
    });
  });
});

describe('apiCall: conflictCodes', () => {
  const CODES = ['TURNO', 'PLAN'] as const;

  it.each(CODES)('un 409 %s se devuelve como conflict_code con ese código', async (code) => {
    mockFetch(jsonResponse(409, errorBody(code)));
    expect(await apiCall('PUT', '/x', { conflictCodes: CODES, parse: parseAny })).toEqual({
      kind: 'conflict_code',
      code,
    });
  });

  it('un 409 con un código no listado sigue siendo un error genérico', async () => {
    mockFetch(jsonResponse(409, errorBody('OTRO')));
    expect(await apiCall('PUT', '/x', { conflictCodes: CODES, parse: parseAny })).toEqual({
      kind: 'error',
    });
  });

  it('un 409 sin cuerpo reconocible es un error', async () => {
    mockFetch(jsonResponse(409, { cualquier: 'cosa' }));
    expect(await apiCall('PUT', '/x', { conflictCodes: CODES, parse: parseAny })).toEqual({
      kind: 'error',
    });
  });

  it('el código solo cuenta en un 409: con otro estado se aplica la regla de ese estado', async () => {
    mockFetch(jsonResponse(500, errorBody('TURNO')));
    expect(await apiCall('PUT', '/x', { conflictCodes: CODES, parse: parseAny })).toEqual({
      kind: 'error',
    });
    mockFetch(jsonResponse(404, errorBody('TURNO')));
    expect(await apiCall('PUT', '/x', { conflictCodes: CODES, parse: parseAny })).toEqual({
      kind: 'not_found',
    });
  });

  it('puede combinarse con limitCode y conflictCode', async () => {
    mockFetch(jsonResponse(409, errorBody('LIMITE')));
    expect(
      await apiCall('PUT', '/x', { limitCode: 'LIMITE', conflictCodes: CODES, parse: parseAny }),
    ).toEqual({ kind: 'limit' });
    mockFetch(jsonResponse(409, errorBody('PLAN')));
    expect(
      await apiCall('PUT', '/x', { limitCode: 'LIMITE', conflictCodes: CODES, parse: parseAny }),
    ).toEqual({ kind: 'conflict_code', code: 'PLAN' });
  });
});
