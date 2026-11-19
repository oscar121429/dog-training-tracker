import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSession, login, logout, register } from './auth';

const USER = { id: '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10', email: 'ana@example.com' };
const SESSION = { user: USER, csrfToken: 'csrf-token' };

const jsonResponse = (status: number, body?: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const errorBody = (code: string) => ({ error: { code, message: 'mensaje' } });

const mockFetch = (response: Response | Error) => {
  const fn = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('register', () => {
  const input = { email: 'ana@example.com', password: 'una contraseña muy larga' };

  it('devuelve la cuenta creada sin sesión y envía JSON con cookies same-origin', async () => {
    const fetchMock = mockFetch(jsonResponse(201, { user: USER, emailSent: false }));
    expect(await register(input)).toEqual({
      kind: 'created',
      email: USER.email,
      emailSent: false,
    });
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/api/auth/register');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(JSON.parse(init.body as string)).toEqual(input);
  });

  it.each([
    [409, 'EMAIL_TAKEN', 'unavailable'],
    [400, 'PASSWORD_TOO_COMMON', 'password_too_common'],
    [400, 'VALIDATION_ERROR', 'validation'],
    [403, 'REGISTRATION_CLOSED', 'registration_closed'],
    // Otro 403 (Origin o CSRF) no es «registro cerrado».
    [403, 'ORIGIN_NOT_ALLOWED', 'error'],
    [500, 'INTERNAL_ERROR', 'error'],
  ])('traduce %i %s a %s', async (status, code, kind) => {
    mockFetch(jsonResponse(status, errorBody(code)));
    expect(await register(input)).toEqual({ kind });
  });

  it('traduce 429, cuerpos inesperados y fallos de red', async () => {
    mockFetch(jsonResponse(429, errorBody('RATE_LIMITED')));
    expect(await register(input)).toEqual({ kind: 'rate_limited' });
    mockFetch(jsonResponse(201, { user: USER }));
    expect(await register(input)).toEqual({ kind: 'error' });
    mockFetch(new Error('sin red'));
    expect(await register(input)).toEqual({ kind: 'error' });
  });
});

describe('login', () => {
  const input = { email: 'ana@example.com', password: 'x' };

  it('devuelve la sesión con su token CSRF', async () => {
    mockFetch(jsonResponse(200, SESSION));
    expect(await login(input)).toEqual({ kind: 'ok', session: SESSION });
  });

  it.each([
    [401, 'INVALID_CREDENTIALS', 'invalid_credentials'],
    [403, 'EMAIL_NOT_VERIFIED', 'email_not_verified'],
    [400, 'VALIDATION_ERROR', 'validation'],
    [500, 'INTERNAL_ERROR', 'error'],
  ])('traduce %i %s a %s', async (status, code, kind) => {
    mockFetch(jsonResponse(status, errorBody(code)));
    expect(await login(input)).toEqual({ kind });
  });

  it('trata un 200 con un cuerpo inválido como error, no como sesión', async () => {
    mockFetch(jsonResponse(200, { user: USER }));
    expect(await login(input)).toEqual({ kind: 'error' });
  });

  it('traduce 429 y fallos de red', async () => {
    mockFetch(jsonResponse(429, errorBody('RATE_LIMITED')));
    expect(await login(input)).toEqual({ kind: 'rate_limited' });
    mockFetch(new Error('sin red'));
    expect(await login(input)).toEqual({ kind: 'error' });
  });
});

describe('fetchSession', () => {
  it('devuelve la sesión si el servidor la confirma', async () => {
    const fetchMock = mockFetch(jsonResponse(200, SESSION));
    expect(await fetchSession()).toEqual({ kind: 'authenticated', session: SESSION });
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/api/auth/session');
    expect(init.credentials).toBe('same-origin');
  });

  it('401 es anónimo; cualquier otro fallo o cuerpo inválido es error (nunca autenticado)', async () => {
    mockFetch(jsonResponse(401, errorBody('UNAUTHENTICATED')));
    expect(await fetchSession()).toEqual({ kind: 'anonymous' });
    mockFetch(jsonResponse(500, errorBody('INTERNAL_ERROR')));
    expect(await fetchSession()).toEqual({ kind: 'error' });
    mockFetch(jsonResponse(200, { user: USER }));
    expect(await fetchSession()).toEqual({ kind: 'error' });
    mockFetch(new Error('sin red'));
    expect(await fetchSession()).toEqual({ kind: 'error' });
  });
});

describe('logout', () => {
  it('envía el token CSRF en la cabecera X-CSRF-Token', async () => {
    const fetchMock = mockFetch(jsonResponse(204));
    expect(await logout('csrf-token')).toBe('done');
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/api/auth/logout');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'X-CSRF-Token': 'csrf-token' });
    expect(init.credentials).toBe('same-origin');
  });

  it('una sesión ya inexistente (401) cuenta como cerrada', async () => {
    mockFetch(jsonResponse(401, errorBody('UNAUTHENTICATED')));
    expect(await logout('csrf-token')).toBe('done');
  });

  it('un CSRF rechazado, un 500 o un fallo de red no cuentan como cerrada', async () => {
    mockFetch(jsonResponse(403, errorBody('CSRF_INVALID')));
    expect(await logout('malo')).toBe('error');
    mockFetch(jsonResponse(500, errorBody('INTERNAL_ERROR')));
    expect(await logout('csrf-token')).toBe('error');
    mockFetch(new Error('sin red'));
    expect(await logout('csrf-token')).toBe('error');
  });
});
