import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPetStats } from './stats';

const PET = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const EXERCISE = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const STATS = {
  from: '2026-10-05',
  to: '2026-11-04',
  series: [{ date: '2026-10-30', averageScore: 3.5, scoreCount: 2 }],
  weeks: [{ weekStart: '2026-10-26', activeDays: 1, scoreCount: 2, averageScore: 3.5 }],
};

const jsonResponse = (status: number, body?: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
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

describe('getPetStats', () => {
  it('pide las estadísticas con GET, sin CSRF ni cuerpo, con cookies same-origin', async () => {
    const fn = mockFetch(jsonResponse(200, { stats: STATS }));
    expect(await getPetStats(PET, { from: '2026-10-05', to: '2026-11-04' })).toEqual({
      kind: 'ok',
      data: STATS,
    });
    const [path, init] = lastCall(fn);
    expect(path).toBe(`/api/pets/${PET}/stats?from=2026-10-05&to=2026-11-04`);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({});
  });

  it('añade el ejercicio solo si se indica', async () => {
    const fn = mockFetch(jsonResponse(200, { stats: STATS }));
    await getPetStats(PET, { from: '2026-10-05', to: '2026-11-04', exerciseId: EXERCISE });
    expect(lastCall(fn)[0]).toBe(
      `/api/pets/${PET}/stats?from=2026-10-05&to=2026-11-04&exerciseId=${EXERCISE}`,
    );
  });

  it('codifica el identificador de la mascota en la ruta', async () => {
    const fn = mockFetch(jsonResponse(200, { stats: STATS }));
    await getPetStats('a/b?c', { from: '2026-10-05', to: '2026-11-04' });
    expect(lastCall(fn)[0]).toMatch(/^\/api\/pets\/a%2Fb%3Fc\/stats\?/);
  });

  it('una respuesta 200 que no cumple el esquema es un error, no datos', async () => {
    mockFetch(jsonResponse(200, { stats: { ...STATS, series: [{ date: '2026-10-30' }] } }));
    expect(await getPetStats(PET, { from: '2026-10-05', to: '2026-11-04' })).toEqual({
      kind: 'error',
    });
  });

  it('401, 404, 500 y fallo de red se traducen a su resultado', async () => {
    const params = { from: '2026-10-05', to: '2026-11-04' };
    mockFetch(jsonResponse(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } }));
    expect((await getPetStats(PET, params)).kind).toBe('unauthenticated');
    mockFetch(jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'x' } }));
    expect((await getPetStats(PET, params)).kind).toBe('not_found');
    mockFetch(jsonResponse(500, { error: { code: 'INTERNAL_ERROR', message: 'x' } }));
    expect((await getPetStats(PET, params)).kind).toBe('error');
    mockFetch(new Error('sin red'));
    expect((await getPetStats(PET, params)).kind).toBe('error');
  });
});
