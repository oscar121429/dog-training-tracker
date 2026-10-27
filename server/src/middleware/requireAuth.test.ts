import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { AuthService } from '../auth/authService.js';
import { generateSessionId } from '../auth/sessionTokens.js';
import { buildHttpConfig } from '../config/http.js';
import { getSetCookies } from '../testing/setCookie.js';
import { errorHandler } from './errorHandler.js';
import { createRequireAuth, getAuthContext } from './requireAuth.js';

const USER = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'ana@example.com' };
const EXPIRES_AT = new Date('2030-07-15T12:00:00.000Z');
const UNAUTHENTICATED = { error: { code: 'UNAUTHENTICATED', message: 'Debes iniciar sesión' } };

const setup = (origin = 'http://localhost:5173') => {
  const httpConfig = buildHttpConfig({ APP_ORIGIN: origin });
  const resolveSession = vi.fn<AuthService['resolveSession']>();
  const authService = {
    register: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    resolveSession,
  } as unknown as AuthService;
  const reached = vi.fn();
  const app = express();
  app.get('/private', createRequireAuth({ authService, httpConfig }), (_req, res) => {
    reached();
    res.json({ auth: getAuthContext(res) });
  });
  app.use(errorHandler);
  return { app, resolveSession, reached, cookieName: httpConfig.sessionCookie.name };
};

describe('requireAuth', () => {
  it('sin cookie: 401 sin consultar la base de datos y sin tocar cookies', async () => {
    const { app, resolveSession, reached } = setup();

    const response = await request(app).get('/private');

    expect(response.status).toBe(401);
    expect(response.body).toEqual(UNAUTHENTICATED);
    expect(resolveSession).not.toHaveBeenCalled();
    expect(reached).not.toHaveBeenCalled();
    expect(getSetCookies(response.headers)).toEqual([]);
  });

  it('con la cookie del otro entorno: se ignora (401 sin consultar ni borrar nada)', async () => {
    const { app, resolveSession } = setup('http://localhost:5173');

    const response = await request(app)
      .get('/private')
      .set('Cookie', `__Host-dogapp_sid=${generateSessionId()}`);

    expect(response.status).toBe(401);
    expect(resolveSession).not.toHaveBeenCalled();
    expect(getSetCookies(response.headers)).toEqual([]);
  });

  it('con la cookie de desarrollo en un entorno https: se ignora', async () => {
    const { app, resolveSession } = setup('https://app.example.com');

    const response = await request(app)
      .get('/private')
      .set('Cookie', `dogapp_sid=${generateSessionId()}`);

    expect(response.status).toBe(401);
    expect(resolveSession).not.toHaveBeenCalled();
  });

  it.each([
    ['malformada', 'esto-no-es-un-identificador'],
    ['demasiado corta', 'A'.repeat(42)],
    ['no canónica', `${'A'.repeat(42)}B`],
    ['entre comillas', `"${'A'.repeat(43)}"`],
  ])('cookie %s: 401, no se consulta y se ordena borrarla', async (_name, value) => {
    const { app, resolveSession, cookieName } = setup();

    const response = await request(app).get('/private').set('Cookie', `${cookieName}=${value}`);

    expect(response.status).toBe(401);
    expect(response.body).toEqual(UNAUTHENTICATED);
    expect(resolveSession).not.toHaveBeenCalled();
    const [cleared] = getSetCookies(response.headers);
    expect(cleared?.name).toBe(cookieName);
    expect(cleared?.value).toBe('');
  });

  it('cookie duplicada: 401, ni siquiera se consulta una de ellas y se ordena borrarla', async () => {
    const { app, resolveSession, cookieName } = setup();

    const response = await request(app)
      .get('/private')
      .set('Cookie', `${cookieName}=${generateSessionId()}; ${cookieName}=${generateSessionId()}`);

    expect(response.status).toBe(401);
    expect(resolveSession).not.toHaveBeenCalled();
    expect(getSetCookies(response.headers)[0]?.value).toBe('');
  });

  it('sesión inexistente, caducada, inactiva o revocada (el servicio devuelve null): 401 y borra la cookie', async () => {
    const { app, resolveSession, cookieName } = setup();
    resolveSession.mockResolvedValue(null);
    const sessionId = generateSessionId();

    const response = await request(app).get('/private').set('Cookie', `${cookieName}=${sessionId}`);

    expect(response.status).toBe(401);
    expect(response.body).toEqual(UNAUTHENTICATED);
    expect(resolveSession).toHaveBeenCalledExactlyOnceWith(sessionId);
    const [cleared] = getSetCookies(response.headers);
    expect(cleared?.name).toBe(cookieName);
    expect(cleared?.value).toBe('');
    expect(cleared?.attributes).toMatchObject({ httponly: true, samesite: 'Lax', path: '/' });
  });

  it('en https el borrado usa __Host-dogapp_sid con Secure', async () => {
    const { app, resolveSession, cookieName } = setup('https://app.example.com');
    resolveSession.mockResolvedValue(null);

    const response = await request(app)
      .get('/private')
      .set('Cookie', `${cookieName}=${generateSessionId()}`);

    const [cleared] = getSetCookies(response.headers);
    expect(cleared?.name).toBe('__Host-dogapp_sid');
    expect(cleared?.attributes).toMatchObject({ secure: true, path: '/' });
  });

  it('sesión válida: continúa y expone usuario, token CSRF y caducidad, sin identificador de sesión', async () => {
    const { app, resolveSession, reached, cookieName } = setup();
    resolveSession.mockResolvedValue({
      user: USER,
      csrfToken: 'csrf-de-la-sesion',
      expiresAt: EXPIRES_AT,
    });
    const sessionId = generateSessionId();

    const response = await request(app).get('/private').set('Cookie', `${cookieName}=${sessionId}`);

    expect(response.status).toBe(200);
    expect(reached).toHaveBeenCalledTimes(1);
    expect(response.body.auth).toEqual({
      user: USER,
      csrfToken: 'csrf-de-la-sesion',
      expiresAt: EXPIRES_AT.toISOString(),
    });
    expect(JSON.stringify(response.body)).not.toContain(sessionId);
    expect(getSetCookies(response.headers)).toEqual([]);
  });

  it('un fallo de infraestructura no es "no autenticado": 500 genérico, sin tocar la cookie', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, resolveSession, reached, cookieName } = setup();
    resolveSession.mockRejectedValue(new Error('conexión rechazada postgresql://u:clave@db'));

    const response = await request(app)
      .get('/private')
      .set('Cookie', `${cookieName}=${generateSessionId()}`);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(reached).not.toHaveBeenCalled();
    expect(JSON.stringify(response.body)).not.toContain('clave');
    consoleError.mockRestore();
  });

  it('getAuthContext falla si requireAuth no se ejecutó (error de programación, no un acceso)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = express();
    app.get('/x', (_req, res) => {
      res.json(getAuthContext(res));
    });
    app.use(errorHandler);

    expect((await request(app).get('/x')).status).toBe(500);
    vi.restoreAllMocks();
  });
});
