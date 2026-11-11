import { afterEach, describe, expect, it, vi } from 'vitest';
import { deletePetPhoto, uploadPetPhoto } from './petPhoto';

const PET = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const PHOTO = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });

const respond = (status: number, body?: unknown) =>
  vi.fn(async () =>
    status === 204
      ? new Response(null, { status })
      : new Response(body === undefined ? null : JSON.stringify(body), { status }),
  );

afterEach(() => vi.unstubAllGlobals());

describe('uploadPetPhoto', () => {
  it('envía el JPEG como cuerpo binario con su tipo, el token CSRF y la sesión por cookie', async () => {
    const fetchMock = respond(200, { photoUrl: `/api/pets/${PET}/photo?v=1` });
    vi.stubGlobal('fetch', fetchMock);
    const outcome = await uploadPetPhoto('csrf', PET, PHOTO);
    expect(outcome).toEqual({ kind: 'ok', photoUrl: `/api/pets/${PET}/photo?v=1` });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/pets/${PET}/photo`);
    expect(init.method).toBe('PUT');
    expect(init.body).toBe(PHOTO);
    expect(init.credentials).toBe('same-origin');
    expect(init.headers).toEqual({ 'Content-Type': 'image/jpeg', 'X-CSRF-Token': 'csrf' });
  });

  it('401/403 → sin sesión; 404 → no encontrada', async () => {
    for (const [status, kind] of [
      [401, 'unauthenticated'],
      [403, 'unauthenticated'],
      [404, 'not_found'],
    ] as const) {
      vi.stubGlobal('fetch', respond(status, { error: { code: 'X', message: 'y' } }));
      expect(await uploadPetPhoto('csrf', PET, PHOTO)).toEqual({ kind });
    }
  });

  it('413 → mensaje de «demasiado grande»; 400 INVALID_IMAGE → el mensaje del servidor', async () => {
    vi.stubGlobal('fetch', respond(413, { error: { code: 'PAYLOAD_TOO_LARGE', message: 'x' } }));
    expect(await uploadPetPhoto('csrf', PET, PHOTO)).toMatchObject({
      kind: 'invalid',
      message: expect.stringContaining('demasiado grande') as string,
    });
    vi.stubGlobal(
      'fetch',
      respond(400, {
        error: { code: 'INVALID_IMAGE', message: 'La fotografía debe ser cuadrada.' },
      }),
    );
    expect(await uploadPetPhoto('csrf', PET, PHOTO)).toEqual({
      kind: 'invalid',
      message: 'La fotografía debe ser cuadrada.',
    });
  });

  it('un 400 o 415 con otro código no muestra el texto del servidor', async () => {
    vi.stubGlobal(
      'fetch',
      respond(415, { error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'detalle interno' } }),
    );
    const outcome = await uploadPetPhoto('csrf', PET, PHOTO);
    expect(outcome).toMatchObject({ kind: 'invalid' });
    expect(JSON.stringify(outcome)).not.toContain('detalle interno');
  });

  it('error del servidor, respuesta con forma inesperada o fallo de red → error', async () => {
    vi.stubGlobal('fetch', respond(500, { error: { code: 'INTERNAL_ERROR', message: 'x' } }));
    expect(await uploadPetPhoto('csrf', PET, PHOTO)).toEqual({ kind: 'error' });
    vi.stubGlobal('fetch', respond(200, { otra: 1 }));
    expect(await uploadPetPhoto('csrf', PET, PHOTO)).toEqual({ kind: 'error' });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')));
    expect(await uploadPetPhoto('csrf', PET, PHOTO)).toEqual({ kind: 'error' });
  });

  it('una cancelación (AbortSignal) se distingue de un fallo de red', async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        controller.abort();
        if (init.signal?.aborted) throw new DOMException('abortado', 'AbortError');
        return new Response(null, { status: 200 });
      }),
    );
    expect(await uploadPetPhoto('csrf', PET, PHOTO, controller.signal)).toEqual({
      kind: 'aborted',
    });
  });
});

describe('deletePetPhoto', () => {
  it('204 y 404 (ya no había fotografía) cuentan como hecho', async () => {
    for (const status of [204, 404]) {
      vi.stubGlobal('fetch', respond(status, { error: { code: 'NOT_FOUND', message: 'x' } }));
      expect(await deletePetPhoto('csrf', PET)).toEqual({ kind: 'ok', photoUrl: null });
    }
  });

  it('envía DELETE con CSRF; 401/403 → sin sesión; 500 y red → error', async () => {
    const fetchMock = respond(204);
    vi.stubGlobal('fetch', fetchMock);
    await deletePetPhoto('csrf', PET);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('DELETE');
    expect(init.headers).toEqual({ 'X-CSRF-Token': 'csrf' });
    vi.stubGlobal('fetch', respond(403, { error: { code: 'CSRF_INVALID', message: 'x' } }));
    expect(await deletePetPhoto('csrf', PET)).toEqual({ kind: 'unauthenticated' });
    vi.stubGlobal('fetch', respond(500));
    expect(await deletePetPhoto('csrf', PET)).toEqual({ kind: 'error' });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')));
    expect(await deletePetPhoto('csrf', PET)).toEqual({ kind: 'error' });
  });
});
