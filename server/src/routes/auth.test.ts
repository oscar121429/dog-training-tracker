import {
  apiErrorResponseSchema,
  registerResponseSchema,
  type RegisterRequest,
} from '@dog-training/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService, RegisterResult } from '../auth/authService.js';
import { generateCsrfToken, generateSessionId } from '../auth/sessionTokens.js';
import { buildHttpConfig } from '../config/http.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { getSetCookies } from '../testing/setCookie.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';

const USER_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const PASSWORD = 'una-clave-larga-123';
const REGISTER = '/api/auth/register';
const DAY_MS = 24 * 3600 * 1000;

const successResult = (overrides: { expiresAt?: Date; sessionId?: string } = {}) => {
  const session = {
    sessionId: overrides.sessionId ?? generateSessionId(),
    csrfToken: generateCsrfToken(),
    expiresAt: overrides.expiresAt ?? new Date(Date.now() + 30 * DAY_MS),
  };
  const result: RegisterResult = {
    ok: true,
    user: { id: USER_ID, email: 'ana@example.com' },
    session,
  };
  return { result, session };
};

const setup = (options: { appOrigin?: string } = {}) => {
  const lines: string[] = [];
  const securityLogger = createSecurityLogger({
    info: (line) => lines.push(line),
    warn: (line) => lines.push(line),
  });
  const authService = {
    register: vi.fn<AuthService['register']>(),
    login: vi.fn<AuthService['login']>(),
    logout: vi.fn<AuthService['logout']>(),
    resolveSession: vi.fn<AuthService['resolveSession']>(),
  };
  const httpConfig = buildHttpConfig({ APP_ORIGIN: options.appOrigin ?? TEST_APP_ORIGIN });
  const app = createApp(
    testAppDeps({
      checkDatabase: async () => true,
      authService,
      httpConfig,
      securityLogger,
    }),
  );
  return { app, authService, lines, origin: httpConfig.appOrigin };
};

type App = ReturnType<typeof setup>['app'];

const register = (app: App, body: unknown, origin = TEST_APP_ORIGIN) =>
  request(app)
    .post(REGISTER)
    .set('Origin', origin)
    .set('Content-Type', 'application/json')
    .send(typeof body === 'string' ? body : JSON.stringify(body));

const validBody = { email: 'ana@example.com', password: PASSWORD };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/auth/register: éxito', () => {
  it('responde 201 con el usuario público y el token CSRF, validados con el esquema compartido', async () => {
    const { app, authService } = setup();
    const { result, session } = successResult();
    authService.register.mockResolvedValue(result);

    const response = await register(app, validBody);

    expect(response.status).toBe(201);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(registerResponseSchema.parse(response.body)).toEqual({
      user: { id: USER_ID, email: 'ana@example.com' },
      csrfToken: session.csrfToken,
    });
  });

  it('llama al servicio una sola vez con los datos validados y normalizados', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValue(successResult().result);

    await register(app, { email: '  ANA@Example.COM ', password: PASSWORD });

    expect(authService.register).toHaveBeenCalledTimes(1);
    const input: RegisterRequest | undefined = authService.register.mock.calls[0]?.[0];
    expect(input).toEqual({ email: 'ana@example.com', password: PASSWORD });
    expect(authService.login).not.toHaveBeenCalled();
    expect(authService.resolveSession).not.toHaveBeenCalled();
  });

  it('emite una única cookie de sesión (desarrollo) con los atributos acordados', async () => {
    const { app, authService } = setup();
    const { result, session } = successResult();
    authService.register.mockResolvedValue(result);

    const response = await register(app, validBody);

    const cookies = getSetCookies(response.headers);
    expect(cookies).toHaveLength(1);
    const cookie = cookies[0];
    expect(cookie?.name).toBe('dogapp_sid');
    expect(cookie?.value).toBe(session.sessionId);
    expect(cookie?.attributes).toMatchObject({ httponly: true, samesite: 'Lax', path: '/' });
    expect(cookie?.attributes).not.toHaveProperty('secure');
    expect(cookie?.attributes).not.toHaveProperty('domain');
    const maxAge = Number(cookie?.attributes['max-age']);
    expect(maxAge).toBeLessThanOrEqual(30 * 24 * 3600);
    expect(maxAge).toBeGreaterThan(30 * 24 * 3600 - 60);
  });

  it('con la web en https emite __Host-dogapp_sid con Secure y HSTS', async () => {
    const origin = 'https://app.example.com';
    const { app, authService } = setup({ appOrigin: origin });
    authService.register.mockResolvedValue(successResult().result);

    const response = await register(app, validBody, origin);

    expect(response.status).toBe(201);
    const cookie = getSetCookies(response.headers)[0];
    expect(cookie?.name).toBe('__Host-dogapp_sid');
    expect(cookie?.attributes).toMatchObject({
      httponly: true,
      secure: true,
      samesite: 'Lax',
      path: '/',
    });
    expect(cookie?.attributes).not.toHaveProperty('domain');
    expect(response.headers['strict-transport-security']).toBe('max-age=15552000');
  });

  it('el identificador de sesión viaja solo en la cookie: el cuerpo no lo contiene ni hay hashes', async () => {
    const { app, authService } = setup();
    const { result, session } = successResult();
    authService.register.mockResolvedValue(result);

    const response = await register(app, validBody);

    const bodyText = JSON.stringify(response.body);
    expect(bodyText).not.toContain(session.sessionId);
    expect(bodyText).not.toContain(PASSWORD);
    expect(bodyText).not.toMatch(/hash|sessionId|expiresAt/i);
    expect(Object.keys(response.body).sort()).toEqual(['csrfToken', 'user']);
    expect(Object.keys(response.body.user).sort()).toEqual(['email', 'id']);
    // Ninguna otra cabecera lo repite.
    const headersExceptCookie = JSON.stringify({ ...response.headers, 'set-cookie': undefined });
    expect(headersExceptCookie).not.toContain(session.sessionId);
  });

  it('las respuestas llevan Cache-Control: no-store y las cabeceras de seguridad de la API', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValue(successResult().result);

    const { headers } = await register(app, validBody);

    expect(headers['cache-control']).toBe('no-store');
    expect(headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'");
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-powered-by']).toBeUndefined();
  });

  it('una cookie de sesión previa del cliente se ignora: se emite un identificador nuevo', async () => {
    const { app, authService } = setup();
    const { result, session } = successResult();
    authService.register.mockResolvedValue(result);
    const oldSessionId = generateSessionId();

    const response = await register(app, validBody).set('Cookie', `dogapp_sid=${oldSessionId}`);

    expect(authService.register).toHaveBeenCalledTimes(1);
    expect(authService.register.mock.calls[0]).toHaveLength(1);
    const cookie = getSetCookies(response.headers)[0];
    expect(cookie?.value).toBe(session.sessionId);
    expect(cookie?.value).not.toBe(oldSessionId);
  });
});

describe('POST /api/auth/register: resultados de negocio', () => {
  it('correo duplicado: 409 EMAIL_TAKEN, sin cookie', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValue({ ok: false, error: 'EMAIL_TAKEN' });

    const response = await register(app, validBody);

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: { code: 'EMAIL_TAKEN', message: 'Ya existe una cuenta con ese correo' },
    });
    expect(apiErrorResponseSchema.safeParse(response.body).success).toBe(true);
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('contraseña común: 400 PASSWORD_TOO_COMMON, sin cookie', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValue({ ok: false, error: 'PASSWORD_TOO_COMMON' });

    const response = await register(app, validBody);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: {
        code: 'PASSWORD_TOO_COMMON',
        message: 'Esa contraseña es demasiado común. Elige otra',
      },
    });
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(JSON.stringify(response.body)).not.toContain(PASSWORD);
  });

  it('fallo interno del servicio: 500 genérico, sin cookie y sin detalles', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService } = setup();
    authService.register.mockRejectedValue(
      new Error('connection refused postgresql://usuario:clave-secreta@db.interno/base'),
    );

    const response = await register(app, validBody);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(JSON.stringify(response.body)).not.toMatch(/clave-secreta|db\.interno|postgresql/);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(consoleError).toHaveBeenCalled();
  });

  it('si el servicio devuelve una sesión ya caducada, no se emite cookie y la respuesta es 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService } = setup();
    authService.register.mockResolvedValue(
      successResult({ expiresAt: new Date(Date.now() - DAY_MS) }).result,
    );

    const response = await register(app, validBody);

    expect(response.status).toBe(500);
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
  });
});

describe('POST /api/auth/register: protecciones previas al servicio', () => {
  it.each([
    ['sin cabecera Origin', undefined],
    ['Origin: null', 'null'],
    ['otro origen', 'https://evil.example'],
    ['otro puerto', 'http://localhost:5174'],
    ['con barra final', 'http://localhost:5173/'],
  ])(
    '%s: 403 ORIGIN_NOT_ALLOWED, el servicio no se invoca y no hay cookie',
    async (_name, origin) => {
      const { app, authService } = setup();
      const req = request(app)
        .post(REGISTER)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify(validBody));

      const response = await (origin === undefined ? req : req.set('Origin', origin));

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
      expect(authService.register).not.toHaveBeenCalled();
      expect(getSetCookies(response.headers)).toEqual([]);
      expect(response.headers['cache-control']).toBe('no-store');
    },
  );

  it.each([
    ['sin Content-Type', undefined, ''],
    ['text/plain', 'text/plain', JSON.stringify(validBody)],
    [
      'formulario urlencoded',
      'application/x-www-form-urlencoded',
      `email=a%40b.com&password=${PASSWORD}`,
    ],
    ['multipart', 'multipart/form-data; boundary=x', '--x--'],
    ['application/xml', 'application/xml', '<a/>'],
  ])(
    '%s: 415 UNSUPPORTED_MEDIA_TYPE y el servicio no se invoca',
    async (_name, contentType, body) => {
      const { app, authService } = setup();
      const req = request(app).post(REGISTER).set('Origin', TEST_APP_ORIGIN);

      const response = await (contentType === undefined
        ? req
        : req.set('Content-Type', contentType).send(body));

      expect(response.status).toBe(415);
      expect(response.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect(authService.register).not.toHaveBeenCalled();
      expect(getSetCookies(response.headers)).toEqual([]);
    },
  );

  it('acepta application/json con charset', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValue(successResult().result);
    const response = await request(app)
      .post(REGISTER)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json; charset=utf-8')
      .send(JSON.stringify(validBody));
    expect(response.status).toBe(201);
  });

  it.each([
    ['cuerpo vacío', {}],
    ['sin contraseña', { email: 'ana@example.com' }],
    ['sin correo', { password: PASSWORD }],
    ['correo inválido', { email: 'no-es-un-correo', password: PASSWORD }],
    ['correo vacío', { email: '', password: PASSWORD }],
    ['contraseña corta (11)', { email: 'ana@example.com', password: 'a'.repeat(11) }],
    ['contraseña larga (129)', { email: 'ana@example.com', password: 'a'.repeat(129) }],
    ['tipos erróneos', { email: 1, password: ['x'] }],
    ['campo userId', { ...validBody, userId: USER_ID }],
    ['campo isAdmin', { ...validBody, isAdmin: true }],
    ['un array', [validBody]],
  ])('%s: 400 VALIDATION_ERROR y el servicio no se invoca', async (_name, body) => {
    const { app, authService } = setup();

    const response = await register(app, body);

    expect(response.status).toBe(400);
    const parsed = apiErrorResponseSchema.parse(response.body);
    expect(parsed.error.code).toBe('VALIDATION_ERROR');
    expect(parsed.error.details?.length).toBeGreaterThan(0);
    expect(authService.register).not.toHaveBeenCalled();
    expect(getSetCookies(response.headers)).toEqual([]);
  });

  it('los errores de validación nunca reflejan los valores enviados', async () => {
    const { app } = setup();
    const response = await register(app, {
      email: 'correo-invalido-secreto',
      password: 'corta-secreta',
      campoExtra: 'valor-extra-secreto',
    });

    const text = JSON.stringify(response.body);
    expect(response.status).toBe(400);
    for (const leaked of [
      'correo-invalido-secreto',
      'corta-secreta',
      'valor-extra-secreto',
      'campoExtra',
    ]) {
      expect(text).not.toContain(leaked);
    }
  });

  it('JSON mal formado: 400 INVALID_JSON; cuerpo demasiado grande: 413', async () => {
    const { app, authService } = setup();

    const malformed = await register(app, '{"email": ');
    const oversized = await register(app, JSON.stringify({ data: 'a'.repeat(101 * 1024) }));

    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_JSON');
    expect(oversized.status).toBe(413);
    expect(oversized.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(authService.register).not.toHaveBeenCalled();
  });

  it('precedencia: Origin antes que Content-Type, y este antes que la validación', async () => {
    const { app } = setup();

    const badOriginAndType = await request(app)
      .post(REGISTER)
      .set('Origin', 'https://evil.example')
      .set('Content-Type', 'text/plain')
      .send('x');
    const badTypeAndBody = await request(app)
      .post(REGISTER)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'text/plain')
      .send('x');
    const badOriginAndJson = await register(app, '{mal', 'https://evil.example');

    expect(badOriginAndType.status).toBe(403);
    expect(badTypeAndBody.status).toBe(415);
    expect(badOriginAndJson.status).toBe(403);
  });

  it('otros métodos y rutas bajo /api/auth que no existen: 404', async () => {
    const { app } = setup();
    const getRegister = await request(app).get(REGISTER);
    const unknownPost = await request(app)
      .post('/api/auth/no-existe')
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send('{}');
    const unknownGet = await request(app).get('/api/auth/no-existe');
    // Rutas de la Etapa 5 (verificación por correo): todavía no existen.
    const verify = await request(app)
      .post('/api/auth/verify-email')
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send('{}');

    for (const response of [getRegister, unknownPost, unknownGet, verify]) {
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
    }
  });
});

describe('POST /api/auth/register: registro de seguridad', () => {
  it('registra eventos con lista blanca y nunca contraseñas, cookies, tokens ni el correo', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService, lines } = setup();
    const { result, session } = successResult();

    authService.register.mockResolvedValueOnce(result);
    await register(app, validBody).set('Cookie', 'dogapp_sid=cookie-secreta-previa');
    authService.register.mockResolvedValueOnce({ ok: false, error: 'EMAIL_TAKEN' });
    await register(app, validBody);
    authService.register.mockResolvedValueOnce({ ok: false, error: 'PASSWORD_TOO_COMMON' });
    await register(app, validBody);
    await register(app, { email: 'x', password: 'corta-secreta' });
    await register(app, validBody, 'https://evil.example');
    await request(app)
      .post(REGISTER)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'text/plain')
      .send(PASSWORD);

    const events = lines.map((line) => JSON.parse(line).event);
    expect(events).toEqual([
      'register_succeeded',
      'register_email_taken',
      'register_password_too_common',
      'validation_failed',
      'origin_rejected',
      'unsupported_media_type',
    ]);
    expect(JSON.parse(lines[0] ?? '').userId).toBe(USER_ID);

    const everything = [
      ...lines,
      ...consoleLog.mock.calls.flat().map(String),
      ...consoleWarn.mock.calls.flat().map(String),
      ...consoleError.mock.calls.flat().map(String),
    ].join('\n');
    for (const secret of [
      PASSWORD,
      'corta-secreta',
      session.sessionId,
      session.csrfToken,
      'cookie-secreta-previa',
      'dogapp_sid',
      'ana@example.com',
      'argon2',
    ]) {
      expect(everything).not.toContain(secret);
    }
  });
});
