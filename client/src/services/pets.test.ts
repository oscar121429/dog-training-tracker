import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPet, deletePet, getPet, listPets, updatePet } from './pets';

const PET = {
  id: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
  name: 'Luna',
  breed: null,
  birthDate: null,
  weightKg: null,
  sex: null,
  notes: null,
  photoUrl: null,
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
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

describe('listPets / getPet (lecturas)', () => {
  it('lista las mascotas sin CSRF ni cuerpo, con cookies same-origin', async () => {
    const fn = mockFetch(jsonResponse(200, { pets: [PET] }));
    expect(await listPets()).toEqual({ kind: 'ok', data: [PET] });
    const [path, init] = lastCall(fn);
    expect(path).toBe('/api/pets');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({});
  });

  it('codifica el identificador en la ruta', async () => {
    const fn = mockFetch(jsonResponse(200, { pet: PET }));
    await getPet('a/b?c');
    expect(lastCall(fn)[0]).toBe('/api/pets/a%2Fb%3Fc');
  });

  it('una respuesta 200 con un cuerpo que no cumple el esquema es un error, no datos', async () => {
    mockFetch(jsonResponse(200, { pets: [{ ...PET, userId: 'x' }] }));
    expect(await listPets()).toEqual({ kind: 'error' });
    mockFetch(jsonResponse(200, { nope: true }));
    expect(await getPet(PET.id)).toEqual({ kind: 'error' });
  });
});

describe('traducción de errores', () => {
  it.each([
    [401, errorBody('UNAUTHENTICATED'), { kind: 'unauthenticated' }],
    [403, errorBody('CSRF_INVALID'), { kind: 'unauthenticated' }],
    [404, errorBody('NOT_FOUND'), { kind: 'not_found' }],
    [409, errorBody('PET_LIMIT_REACHED'), { kind: 'limit' }],
    [409, errorBody('OTRO'), { kind: 'error' }],
    [500, errorBody('INTERNAL_ERROR'), { kind: 'error' }],
  ])('%i %j', async (status, body, expected) => {
    mockFetch(jsonResponse(status, body));
    expect(await createPet('csrf', { name: 'A' })).toEqual(expected);
  });

  it('400 de validación devuelve los errores por campo (el primero de cada uno)', async () => {
    mockFetch(
      jsonResponse(
        400,
        errorBody('VALIDATION_ERROR', [
          { path: 'name', message: 'El nombre es obligatorio' },
          { path: 'name', message: 'otro' },
          { path: 'weightKg', message: 'El peso debe ser mayor que 0' },
          { path: '', message: 'Campo no permitido' },
        ]),
      ),
    );
    expect(await createPet('csrf', { name: '' })).toEqual({
      kind: 'validation',
      fieldErrors: { name: 'El nombre es obligatorio', weightKg: 'El peso debe ser mayor que 0' },
    });
  });

  it('un fallo de red es un error', async () => {
    mockFetch(new Error('sin red'));
    expect(await listPets()).toEqual({ kind: 'error' });
  });
});

describe('escrituras', () => {
  it('createPet envía JSON, cookies y X-CSRF-Token, y nunca un userId', async () => {
    const fn = mockFetch(jsonResponse(201, { pet: PET }));
    expect(await createPet('csrf-123', { name: 'Luna', weightKg: 12.5 })).toEqual({
      kind: 'ok',
      data: PET,
    });
    const [path, init] = lastCall(fn);
    expect(path).toBe('/api/pets');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.headers).toEqual({
      'X-CSRF-Token': 'csrf-123',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(init.body as string)).toEqual({ name: 'Luna', weightKg: 12.5 });
  });

  it('updatePet usa PUT sobre la mascota indicada', async () => {
    const fn = mockFetch(jsonResponse(200, { pet: PET }));
    await updatePet('csrf-123', PET.id, { name: 'Luna II' });
    const [path, init] = lastCall(fn);
    expect(path).toBe(`/api/pets/${PET.id}`);
    expect(init.method).toBe('PUT');
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-123');
  });

  it('deletePet usa DELETE con CSRF, sin cuerpo, y acepta 204', async () => {
    const fn = mockFetch(new Response(null, { status: 204 }));
    expect(await deletePet('csrf-123', PET.id)).toEqual({ kind: 'ok', data: null });
    const [path, init] = lastCall(fn);
    expect(path).toBe(`/api/pets/${PET.id}`);
    expect(init.method).toBe('DELETE');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ 'X-CSRF-Token': 'csrf-123' });
  });
});
