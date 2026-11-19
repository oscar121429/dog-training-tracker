import { apiErrorResponseSchema, authSessionResponseSchema } from '@dog-training/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService, LoginResult, RegisterResult } from '../auth/authService.js';
import { generateCsrfToken, generateSessionId } from '../auth/sessionTokens.js';
import { generateVerificationToken } from '../auth/verificationTokens.js';
import { buildHttpConfig } from '../config/http.js';
import type { RateLimitSettings } from '../middleware/rateLimit.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { getSetCookies } from '../testing/setCookie.js';
import {
  TEST_APP_ORIGIN,
  testAppDeps,
  testEmailLogId,
  unlimitedRateLimits,
} from '../testing/testApp.js';

const USER = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'ana@example.com' };
const PASSWORD = 'una-clave-larga-123';
const LOGIN = '/api/auth/login';
const REGISTER = '/api/auth/register';
const SESSION = '/api/auth/session';
const LOGOUT = '/api/auth/logout';
const DAY_MS = 24 * 3600 * 1000;
const COOKIE = 'dogapp_sid';

const issuedSession = () => ({
  sessionId: generateSessionId(),
  csrfToken: generateCsrfToken(),
  expiresAt: new Date(Date.now() + 30 * DAY_MS),
});

const loginOk = (): { result: LoginResult; session: ReturnType<typeof issuedSession> } => {
  const session = issuedSession();
  return { result: { ok: true, user: USER, session }, session };
};

const setup = (
  options: {
    appOrigin?: string;
    trustProxy?: false | number;
    rateLimits?: RateLimitSettings;
    onLoginSucceeded?: () => void;
  } = {},
) => {
  const lines: string[] = [];
  const securityLogger = createSecurityLogger({
    info: (line) => lines.push(line),
    warn: (line) => lines.push(line),
  });
  const authService = {
    register: vi.fn<AuthService['register']>(),
    login: vi.fn<AuthService['login']>(),
    logout: vi.fn<AuthService['logout']>().mockResolvedValue(undefined),
    resolveSession: vi.fn<AuthService['resolveSession']>(),
  };
  const httpConfig = buildHttpConfig({
    APP_ORIGIN: options.appOrigin ?? TEST_APP_ORIGIN,
    TRUST_PROXY: options.trustProxy ?? false,
    REGISTRATION_OPEN: true,
  });
  const app = createApp(
    testAppDeps({
      checkDatabase: async () => true,
      authService,
      httpConfig,
      securityLogger,
      rateLimits: options.rateLimits ?? unlimitedRateLimits,
      ...(options.onLoginSucceeded ? { onLoginSucceeded: options.onLoginSucceeded } : {}),
    }),
  );
  return { app, authService, lines, origin: httpConfig.appOrigin };
};

type App = ReturnType<typeof setup>['app'];

const post = (app: App, path: string, body: unknown, origin: string | null = TEST_APP_ORIGIN) => {
  const req = request(app).post(path).set('Content-Type', 'application/json');
  return (origin === null ? req : req.set('Origin', origin)).send(
    typeof body === 'string' ? body : JSON.stringify(body),
  );
};

const credentials = { email: 'ana@example.com', password: PASSWORD };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/auth/login: éxito', () => {
  it('responde 200 con usuario y token CSRF (esquema compartido) y cookie de sesión', async () => {
    const { app, authService } = setup();
    const { result, session } = loginOk();
    authService.login.mockResolvedValue(result);

    const response = await post(app, LOGIN, credentials);

    expect(response.status).toBe(200);
    expect(authSessionResponseSchema.parse(response.body)).toEqual({
      user: USER,
      csrfToken: session.csrfToken,
    });
    const cookies = getSetCookies(response.headers);
    expect(cookies).toHaveLength(1);
    expect(cookies[0]?.name).toBe(COOKIE);
    expect(cookies[0]?.value).toBe(session.sessionId);
    expect(cookies[0]?.attributes).toMatchObject({ httponly: true, samesite: 'Lax', path: '/' });
    expect(cookies[0]?.attributes).not.toHaveProperty('secure');
    expect(cookies[0]?.attributes).not.toHaveProperty('domain');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('normaliza el correo, acepta contraseñas cortas (no revela la política) y llama al servicio una vez', async () => {
    const { app, authService } = setup();
    authService.login.mockResolvedValue(loginOk().result);

    await post(app, LOGIN, { email: '  ANA@Example.COM ', password: 'x' });

    expect(authService.login).toHaveBeenCalledExactlyOnceWith({
      email: 'ana@example.com',
      password: 'x',
    });
    expect(authService.register).not.toHaveBeenCalled();
  });

  it('el cuerpo no contiene el identificador de sesión, hashes ni la contraseña', async () => {
    const { app, authService } = setup();
    const { result, session } = loginOk();
    authService.login.mockResolvedValue(result);

    const response = await post(app, LOGIN, credentials);

    const text = JSON.stringify(response.body);
    expect(text).not.toContain(session.sessionId);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toMatch(/hash|sessionId|expiresAt/i);
    expect(Object.keys(response.body).sort()).toEqual(['csrfToken', 'user']);
  });

  it('con la web en https emite __Host-dogapp_sid con Secure', async () => {
    const origin = 'https://app.example.com';
    const { app, authService } = setup({ appOrigin: origin });
    authService.login.mockResolvedValue(loginOk().result);

    const response = await post(app, LOGIN, credentials, origin);

    const cookie = getSetCookies(response.headers)[0];
    expect(cookie?.name).toBe('__Host-dogapp_sid');
    expect(cookie?.attributes).toMatchObject({ secure: true, httponly: true, path: '/' });
  });

  it('registra login_succeeded con el usuario, sin correo ni datos sensibles', async () => {
    const { app, authService, lines } = setup();
    authService.login.mockResolvedValue(loginOk().result);

    await post(app, LOGIN, credentials);

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      event: 'login_succeeded',
      level: 'info',
      status: 200,
      userId: USER.id,
    });
    expect(lines[0]).not.toContain('ana@example.com');
    expect(lines[0]).not.toContain(PASSWORD);
  });
});

describe('POST /api/auth/login: mantenimiento posterior (onLoginSucceeded)', () => {
  it('se invoca una vez tras un login correcto, y la respuesta no cambia', async () => {
    const onLoginSucceeded = vi.fn();
    const { app, authService } = setup({ onLoginSucceeded });
    const { result, session } = loginOk();
    authService.login.mockResolvedValue(result);

    const response = await post(app, LOGIN, credentials);

    expect(response.status).toBe(200);
    expect(response.body.csrfToken).toBe(session.csrfToken);
    expect(onLoginSucceeded).toHaveBeenCalledTimes(1);
    expect(onLoginSucceeded).toHaveBeenCalledWith();
  });

  it('NO se invoca con credenciales inválidas, cuenta sin verificar ni cuerpo inválido', async () => {
    const onLoginSucceeded = vi.fn();
    const { app, authService } = setup({ onLoginSucceeded });

    authService.login.mockResolvedValueOnce({ ok: false, error: 'INVALID_CREDENTIALS' });
    expect((await post(app, LOGIN, credentials)).status).toBe(401);
    authService.login.mockResolvedValueOnce({ ok: false, error: 'EMAIL_NOT_VERIFIED' });
    expect((await post(app, LOGIN, credentials)).status).toBe(403);
    expect((await post(app, LOGIN, { email: 'x' })).status).toBe(400);

    expect(onLoginSucceeded).not.toHaveBeenCalled();
  });

  it('si el mantenimiento lanza, el login sigue siendo correcto (con su cookie)', async () => {
    const { app, authService } = setup({
      onLoginSucceeded: () => {
        throw new Error('fallo del mantenimiento');
      },
    });
    authService.login.mockResolvedValue(loginOk().result);

    const response = await post(app, LOGIN, credentials);

    expect(response.status).toBe(200);
    expect(getSetCookies(response.headers)).toHaveLength(1);
    expect(JSON.stringify(response.body)).not.toContain('fallo del mantenimiento');
  });

  it('sin el gancho configurado, el login funciona igual', async () => {
    const { app, authService } = setup();
    authService.login.mockResolvedValue(loginOk().result);

    expect((await post(app, LOGIN, credentials)).status).toBe(200);
  });
});

describe('POST /api/auth/login: credenciales inválidas', () => {
  it('401 INVALID_CREDENTIALS, sin cookie', async () => {
    const { app, authService } = setup();
    authService.login.mockResolvedValue({ ok: false, error: 'INVALID_CREDENTIALS' });

    const response = await post(app, LOGIN, credentials);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: 'Correo o contraseña incorrectos' },
    });
    expect(apiErrorResponseSchema.safeParse(response.body).success).toBe(true);
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('cuenta inexistente y contraseña incorrecta son indistinguibles (estado, cuerpo y cabeceras)', async () => {
    const { app, authService } = setup();
    authService.login.mockResolvedValue({ ok: false, error: 'INVALID_CREDENTIALS' });

    const unknownAccount = await post(app, LOGIN, {
      email: 'nadie@example.com',
      password: PASSWORD,
    });
    const wrongPassword = await post(app, LOGIN, { email: 'ana@example.com', password: 'otra' });

    // El contador de RateLimit y la fecha cambian entre peticiones; el resto debe ser idéntico.
    const comparable = (headers: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(headers).filter(([name]) => !['date', 'ratelimit'].includes(name)),
      );
    expect(unknownAccount.status).toBe(wrongPassword.status);
    expect(unknownAccount.text).toBe(wrongPassword.text);
    expect(comparable(unknownAccount.headers)).toEqual(comparable(wrongPassword.headers));
  });

  it('registra login_failed con IP e identificador HMAC del correo, nunca el correo ni la contraseña', async () => {
    const { app, authService, lines } = setup();
    authService.login.mockResolvedValue({ ok: false, error: 'INVALID_CREDENTIALS' });

    await post(app, LOGIN, credentials);

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? '');
    expect(entry).toMatchObject({
      event: 'login_failed',
      level: 'warn',
      status: 401,
      method: 'POST',
      path: LOGIN,
      emailId: testEmailLogId('ana@example.com'),
    });
    expect(entry.ip).toMatch(/127\.0\.0\.1$/);
    expect(lines[0]).not.toContain('ana@example.com');
    expect(lines[0]).not.toContain(PASSWORD);
  });

  it('un fallo de infraestructura: 500 genérico, sin cookie, no 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService } = setup();
    authService.login.mockRejectedValue(new Error('conexión rechazada postgresql://u:clave@db'));

    const response = await post(app, LOGIN, credentials);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(JSON.stringify(response.body)).not.toContain('clave');
  });
});

describe('POST /api/auth/login: cuenta sin verificar', () => {
  it('contraseña correcta pero correo sin verificar: 403 EMAIL_NOT_VERIFIED, sin cookie ni sesión', async () => {
    const { app, authService } = setup();
    authService.login.mockResolvedValue({ ok: false, error: 'EMAIL_NOT_VERIFIED' });

    const response = await post(app, LOGIN, credentials);

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      error: {
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Debes verificar tu correo electrónico antes de iniciar sesión',
      },
    });
    expect(apiErrorResponseSchema.safeParse(response.body).success).toBe(true);
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('no revoca la sesión que traiga la petición', async () => {
    const { app, authService } = setup();
    authService.login.mockResolvedValue({ ok: false, error: 'EMAIL_NOT_VERIFIED' });

    await post(app, LOGIN, credentials).set('Cookie', `${COOKIE}=${generateSessionId()}`);

    expect(authService.logout).not.toHaveBeenCalled();
  });

  it('se registra como login_failed (con IP e identificador HMAC, estado 403), sin correo ni contraseña', async () => {
    const { app, authService, lines } = setup();
    authService.login.mockResolvedValue({ ok: false, error: 'EMAIL_NOT_VERIFIED' });

    await post(app, LOGIN, credentials);

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? '');
    expect(entry).toMatchObject({
      event: 'login_failed',
      status: 403,
      emailId: testEmailLogId('ana@example.com'),
    });
    expect(entry.ip).toMatch(/127\.0\.0\.1$/);
    expect(lines[0]).not.toContain('ana@example.com');
    expect(lines[0]).not.toContain(PASSWORD);
  });

  it('cuenta inexistente y contraseña incorrecta siguen siendo la misma respuesta 401 (no revelan el estado de verificación)', async () => {
    const { app, authService } = setup();
    authService.login.mockResolvedValue({ ok: false, error: 'INVALID_CREDENTIALS' });

    const response = await post(app, LOGIN, credentials);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('POST /api/auth/login: protecciones previas al servicio', () => {
  it.each([
    ['sin Origin', null],
    ['Origin null', 'null'],
    ['otro origen', 'https://evil.example'],
  ])('%s: 403 y el servicio no se invoca', async (_name, origin) => {
    const { app, authService } = setup();
    const response = await post(app, LOGIN, credentials, origin);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    expect(authService.login).not.toHaveBeenCalled();
    expect(getSetCookies(response.headers)).toEqual([]);
  });

  it('Content-Type distinto de JSON: 415', async () => {
    const { app, authService } = setup();
    const response = await request(app)
      .post(LOGIN)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(`email=ana%40example.com&password=${PASSWORD}`);
    expect(response.status).toBe(415);
    expect(authService.login).not.toHaveBeenCalled();
  });

  it.each([
    ['cuerpo vacío', {}],
    ['sin contraseña', { email: 'ana@example.com' }],
    ['contraseña vacía', { email: 'ana@example.com', password: '' }],
    ['contraseña de 129 caracteres', { email: 'ana@example.com', password: 'a'.repeat(129) }],
    ['correo inválido', { email: 'no-es-correo', password: PASSWORD }],
    ['campo desconocido', { ...credentials, isAdmin: true }],
    ['un array', [credentials]],
  ])('%s: 400 VALIDATION_ERROR y el servicio no se invoca', async (_name, body) => {
    const { app, authService } = setup();
    const response = await post(app, LOGIN, body);
    expect(response.status).toBe(400);
    expect(apiErrorResponseSchema.parse(response.body).error.code).toBe('VALIDATION_ERROR');
    expect(authService.login).not.toHaveBeenCalled();
  });

  it('JSON mal formado: 400 INVALID_JSON', async () => {
    const { app, authService } = setup();
    const response = await post(app, LOGIN, '{"email": ');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_JSON');
    expect(authService.login).not.toHaveBeenCalled();
  });
});

describe('revocación de la sesión previa al registrarse o iniciar sesión', () => {
  const previous = generateSessionId();

  it('login correcto con una cookie válida: se revoca la anterior DESPUÉS de crear la nueva', async () => {
    const { app, authService } = setup();
    const { result, session } = loginOk();
    const order: string[] = [];
    authService.login.mockImplementation(async () => {
      order.push('login');
      return result;
    });
    authService.logout.mockImplementation(async () => {
      order.push('logout');
    });

    const response = await post(app, LOGIN, credentials).set('Cookie', `${COOKIE}=${previous}`);

    expect(response.status).toBe(200);
    expect(order).toEqual(['login', 'logout']);
    expect(authService.logout).toHaveBeenCalledExactlyOnceWith(previous);
    const cookie = getSetCookies(response.headers)[0];
    expect(cookie?.value).toBe(session.sessionId);
    expect(cookie?.value).not.toBe(previous);
  });

  it('el registro correcto ya no crea sesión: ni emite cookie nueva ni revoca la que traiga la petición', async () => {
    const { app, authService } = setup();
    const result: RegisterResult = {
      ok: true,
      user: USER,
      verificationToken: generateVerificationToken(),
    };
    authService.register.mockResolvedValue(result);

    const response = await post(app, REGISTER, credentials).set('Cookie', `${COOKIE}=${previous}`);

    expect(response.status).toBe(201);
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(authService.logout).not.toHaveBeenCalled();
  });

  it('sin cookie, con cookie inválida, duplicada o de otro entorno: no se revoca nada', async () => {
    const { app, authService } = setup();
    authService.login.mockResolvedValue(loginOk().result);

    await post(app, LOGIN, credentials);
    await post(app, LOGIN, credentials).set('Cookie', `${COOKIE}=basura`);
    await post(app, LOGIN, credentials).set(
      'Cookie',
      `${COOKIE}=${generateSessionId()}; ${COOKIE}=${generateSessionId()}`,
    );
    await post(app, LOGIN, credentials).set('Cookie', `__Host-dogapp_sid=${previous}`);

    expect(authService.logout).not.toHaveBeenCalled();
  });

  it('un login FALLIDO nunca revoca la sesión que trae la petición', async () => {
    const { app, authService } = setup();
    authService.login.mockResolvedValue({ ok: false, error: 'INVALID_CREDENTIALS' });

    await post(app, LOGIN, credentials).set('Cookie', `${COOKIE}=${previous}`);

    expect(authService.logout).not.toHaveBeenCalled();
  });

  it('un registro rechazado (correo repetido, contraseña común) no revoca nada', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValueOnce({ ok: false, error: 'EMAIL_TAKEN' });
    authService.register.mockResolvedValueOnce({ ok: false, error: 'PASSWORD_TOO_COMMON' });

    await post(app, REGISTER, credentials).set('Cookie', `${COOKIE}=${previous}`);
    await post(app, REGISTER, credentials).set('Cookie', `${COOKIE}=${previous}`);

    expect(authService.logout).not.toHaveBeenCalled();
  });

  it('si la revocación falla, el login sigue siendo correcto (200, cookie nueva) y se registra sin datos', async () => {
    const { app, authService, lines } = setup();
    const { result, session } = loginOk();
    authService.login.mockResolvedValue(result);
    authService.logout.mockRejectedValue(
      Object.assign(new Error(`fallo con ${previous} y ana@example.com`), { code: '57P01' }),
    );

    const response = await post(app, LOGIN, credentials).set('Cookie', `${COOKIE}=${previous}`);

    expect(response.status).toBe(200);
    expect(getSetCookies(response.headers)[0]?.value).toBe(session.sessionId);
    const events = lines.map((line) => JSON.parse(line));
    expect(events.map((entry) => entry.event)).toEqual([
      'session_revocation_failed',
      'login_succeeded',
    ]);
    expect(events[0]).toMatchObject({ level: 'warn', errorCode: '57P01' });
    expect(lines.join('\n')).not.toContain(previous);
    expect(lines.join('\n')).not.toContain('ana@example.com');
  });
});

describe('GET /api/auth/session', () => {
  it('con sesión válida: 200 con usuario y token CSRF, sin cookie nueva', async () => {
    const { app, authService } = setup();
    const sessionId = generateSessionId();
    authService.resolveSession.mockResolvedValue({
      user: USER,
      csrfToken: 'csrf-de-la-sesion',
      expiresAt: new Date(Date.now() + DAY_MS),
    });

    const response = await request(app).get(SESSION).set('Cookie', `${COOKIE}=${sessionId}`);

    expect(response.status).toBe(200);
    expect(authSessionResponseSchema.parse(response.body)).toEqual({
      user: USER,
      csrfToken: 'csrf-de-la-sesion',
    });
    expect(authService.resolveSession).toHaveBeenCalledExactlyOnceWith(sessionId);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(JSON.stringify(response.body)).not.toContain(sessionId);
  });

  it('no exige Origin ni token CSRF (método seguro)', async () => {
    const { app, authService } = setup();
    authService.resolveSession.mockResolvedValue({
      user: USER,
      csrfToken: 'csrf',
      expiresAt: new Date(Date.now() + DAY_MS),
    });
    const response = await request(app)
      .get(SESSION)
      .set('Origin', 'https://evil.example')
      .set('Cookie', `${COOKIE}=${generateSessionId()}`);
    expect(response.status).toBe(200);
  });

  it('sin cookie: 401 UNAUTHENTICATED sin consultar', async () => {
    const { app, authService } = setup();
    const response = await request(app).get(SESSION);
    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: { code: 'UNAUTHENTICATED', message: 'Debes iniciar sesión' },
    });
    expect(authService.resolveSession).not.toHaveBeenCalled();
    expect(getSetCookies(response.headers)).toEqual([]);
  });

  it('cookie inválida, duplicada o sesión inexistente/caducada/revocada: 401 y se borra la cookie', async () => {
    const { app, authService } = setup();
    authService.resolveSession.mockResolvedValue(null);

    const missing = await request(app)
      .get(SESSION)
      .set('Cookie', `${COOKIE}=${generateSessionId()}`);
    const malformed = await request(app).get(SESSION).set('Cookie', `${COOKIE}=basura`);
    const duplicated = await request(app)
      .get(SESSION)
      .set('Cookie', `${COOKIE}=${generateSessionId()}; ${COOKIE}=${generateSessionId()}`);

    for (const response of [missing, malformed, duplicated]) {
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
      expect(getSetCookies(response.headers)[0]).toMatchObject({ name: COOKIE, value: '' });
    }
    expect(authService.resolveSession).toHaveBeenCalledTimes(1);
  });

  it('un fallo de infraestructura: 500 genérico y la cookie no se toca', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService } = setup();
    authService.resolveSession.mockRejectedValue(new Error('base de datos caída'));

    const response = await request(app)
      .get(SESSION)
      .set('Cookie', `${COOKIE}=${generateSessionId()}`);

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(getSetCookies(response.headers)).toEqual([]);
  });
});

describe('POST /api/auth/logout', () => {
  const sessionId = generateSessionId();
  const csrfToken = generateCsrfToken();
  const authenticated = (authService: ReturnType<typeof setup>['authService']) =>
    authService.resolveSession.mockResolvedValue({
      user: USER,
      csrfToken,
      expiresAt: new Date(Date.now() + DAY_MS),
    });
  const logout = (app: App, options: { csrf?: string | null; origin?: string | null } = {}) => {
    let req = request(app).post(LOGOUT).set('Cookie', `${COOKIE}=${sessionId}`);
    const origin = options.origin === undefined ? TEST_APP_ORIGIN : options.origin;
    if (origin !== null) req = req.set('Origin', origin);
    const csrf = options.csrf === undefined ? csrfToken : options.csrf;
    if (csrf !== null) req = req.set('X-CSRF-Token', csrf);
    return req;
  };

  it('éxito: revoca la sesión, borra la cookie con los atributos exactos y responde 204 sin cuerpo', async () => {
    const { app, authService, lines } = setup();
    authenticated(authService);

    const response = await logout(app);

    expect(response.status).toBe(204);
    expect(response.text).toBe('');
    expect(authService.logout).toHaveBeenCalledExactlyOnceWith(sessionId);
    const [cleared] = getSetCookies(response.headers);
    expect(cleared?.name).toBe(COOKIE);
    expect(cleared?.value).toBe('');
    expect(cleared?.attributes).toMatchObject({ httponly: true, samesite: 'Lax', path: '/' });
    expect(new Date(String(cleared?.attributes.expires)).getTime()).toBeLessThan(Date.now());
    expect(response.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      event: 'logout_succeeded',
      status: 204,
      userId: USER.id,
    });
  });

  it('en https borra __Host-dogapp_sid con Secure', async () => {
    const origin = 'https://app.example.com';
    const { app, authService } = setup({ appOrigin: origin });
    authenticated(authService);

    const response = await request(app)
      .post(LOGOUT)
      .set('Origin', origin)
      .set('Cookie', `__Host-dogapp_sid=${sessionId}`)
      .set('X-CSRF-Token', csrfToken);

    expect(response.status).toBe(204);
    expect(getSetCookies(response.headers)[0]).toMatchObject({ name: '__Host-dogapp_sid' });
    expect(getSetCookies(response.headers)[0]?.attributes).toMatchObject({ secure: true });
  });

  it('sin Origin o con otro origen: 403 antes de autenticar (el servicio no se toca)', async () => {
    const { app, authService } = setup();
    authenticated(authService);

    for (const origin of [null, 'null', 'https://evil.example']) {
      const response = await logout(app, { origin });
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    }
    expect(authService.resolveSession).not.toHaveBeenCalled();
    expect(authService.logout).not.toHaveBeenCalled();
  });

  it('sin sesión (sin cookie): 401 y no se revoca nada', async () => {
    const { app, authService } = setup();
    const response = await request(app)
      .post(LOGOUT)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', csrfToken);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(authService.logout).not.toHaveBeenCalled();
  });

  it('con una sesión ya inválida: 401, se borra la cookie obsoleta y no se revoca', async () => {
    const { app, authService } = setup();
    authService.resolveSession.mockResolvedValue(null);

    const response = await logout(app);

    expect(response.status).toBe(401);
    expect(getSetCookies(response.headers)[0]).toMatchObject({ name: COOKIE, value: '' });
    expect(authService.logout).not.toHaveBeenCalled();
  });

  it('sin token CSRF o con uno incorrecto: 403 CSRF_INVALID, no se revoca y la cookie no se toca', async () => {
    const { app, authService, lines } = setup();
    authenticated(authService);

    const missing = await logout(app, { csrf: null });
    const wrong = await logout(app, { csrf: generateCsrfToken() });
    const empty = await logout(app, { csrf: '' });

    for (const response of [missing, wrong, empty]) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual({
        error: { code: 'CSRF_INVALID', message: 'Token CSRF no válido' },
      });
      expect(getSetCookies(response.headers)).toEqual([]);
    }
    expect(authService.logout).not.toHaveBeenCalled();
    const entry = JSON.parse(lines[0] ?? '');
    expect(entry).toMatchObject({ event: 'csrf_rejected', userId: USER.id, status: 403 });
    expect(entry.ip).toMatch(/127\.0\.0\.1$/);
  });

  it('el token CSRF de otro usuario (CSRF cruzado) se rechaza', async () => {
    const { app, authService } = setup();
    authenticated(authService);
    const otherUsersToken = generateCsrfToken();

    const response = await logout(app, { csrf: otherUsersToken });

    expect(response.status).toBe(403);
    expect(authService.logout).not.toHaveBeenCalled();
  });

  it('no exige Content-Type JSON ni cuerpo', async () => {
    const { app, authService } = setup();
    authenticated(authService);
    expect((await logout(app)).status).toBe(204);
    expect((await logout(app).set('Content-Type', 'text/plain').send('x')).status).toBe(204);
  });

  it('si la revocación falla: 500 genérico y la cookie se CONSERVA (no se borra)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService, lines } = setup();
    authenticated(authService);
    authService.logout.mockRejectedValue(new Error('base de datos caída'));

    const response = await logout(app);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(lines.map((line) => JSON.parse(line).event)).not.toContain('logout_succeeded');
  });

  it('una cookie duplicada: 401 sin revocar', async () => {
    const { app, authService } = setup();
    const response = await request(app)
      .post(LOGOUT)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Cookie', `${COOKIE}=${sessionId}; ${COOKIE}=${generateSessionId()}`)
      .set('X-CSRF-Token', csrfToken);
    expect(response.status).toBe(401);
    expect(authService.logout).not.toHaveBeenCalled();
    expect(authService.resolveSession).not.toHaveBeenCalled();
  });

  it('una sesión revocada no se puede reutilizar (el servicio ya no la resuelve)', async () => {
    const { app, authService } = setup();
    authService.resolveSession.mockResolvedValueOnce({
      user: USER,
      csrfToken,
      expiresAt: new Date(Date.now() + DAY_MS),
    });
    authService.resolveSession.mockResolvedValue(null);

    expect((await logout(app)).status).toBe(204);
    expect((await logout(app)).status).toBe(401);
    expect((await request(app).get(SESSION).set('Cookie', `${COOKIE}=${sessionId}`)).status).toBe(
      401,
    );
  });
});

describe('límites de peticiones en la aplicación', () => {
  const limits: RateLimitSettings = {
    ...unlimitedRateLimits,
    registerPerIp: { windowMs: 3_600_000, limit: 2 },
    loginPerIp: { windowMs: 3_600_000, limit: 3 },
    loginFailuresPerEmailIp: { windowMs: 3_600_000, limit: 2 },
  };

  it('registro: la 3.ª petición recibe 429 genérico y el servicio no se invoca', async () => {
    const { app, authService } = setup({ rateLimits: limits });
    authService.register.mockResolvedValue({ ok: false, error: 'EMAIL_TAKEN' });

    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await post(app, REGISTER, credentials)).status);

    expect(statuses).toEqual([409, 409, 429, 429]);
    expect(authService.register).toHaveBeenCalledTimes(2);
  });

  it('login por IP: tras 3 peticiones, 429 con Retry-After y cabeceras estándar, sin invocar el servicio', async () => {
    const { app, authService } = setup({ rateLimits: limits });
    authService.login.mockResolvedValue(loginOk().result);

    const responses = [];
    for (let i = 0; i < 4; i += 1) {
      responses.push(await post(app, LOGIN, { email: `u${i}@example.com`, password: PASSWORD }));
    }

    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 429]);
    const limited = responses[3];
    expect(limited?.body).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: 'Demasiados intentos. Inténtalo de nuevo más tarde',
      },
    });
    expect(Number(limited?.headers['retry-after'])).toBeGreaterThan(0);
    expect(limited?.headers['ratelimit-policy']).toBe('3;w=3600');
    expect(limited?.headers['x-ratelimit-limit']).toBeUndefined();
    expect(getSetCookies(limited?.headers ?? {})).toEqual([]);
    expect(authService.login).toHaveBeenCalledTimes(3);
  });

  it('login por correo + IP: tras 2 fallos, el 3.º se bloquea aunque la contraseña sea correcta; otro correo no', async () => {
    // Límite por IP holgado para que solo actúe el de correo + IP.
    const { app, authService } = setup({
      rateLimits: { ...limits, loginPerIp: { windowMs: 3_600_000, limit: 100 } },
    });
    authService.login.mockResolvedValueOnce({ ok: false, error: 'INVALID_CREDENTIALS' });
    authService.login.mockResolvedValueOnce({ ok: false, error: 'INVALID_CREDENTIALS' });
    authService.login.mockResolvedValue(loginOk().result);

    expect((await post(app, LOGIN, credentials)).status).toBe(401);
    expect((await post(app, LOGIN, credentials)).status).toBe(401);
    const blocked = await post(app, LOGIN, credentials);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    // Otro correo desde la misma IP sigue pudiendo intentarlo.
    const other = await post(app, LOGIN, { email: 'luis@example.com', password: PASSWORD });
    expect(other.status).toBe(200);
    expect(authService.login).toHaveBeenCalledTimes(3);
  });

  it('el límite por IP se aplica antes de analizar el cuerpo: con el cupo agotado, un JSON roto recibe 429, no 400', async () => {
    const { app } = setup({ rateLimits: limits });
    for (let i = 0; i < 3; i += 1) await post(app, LOGIN, { email: 'no-es-correo' });

    const response = await post(app, LOGIN, '{"email": ');

    expect(response.status).toBe(429);
  });

  it('las peticiones rechazadas por Origin no consumen cupo', async () => {
    const { app, authService } = setup({ rateLimits: limits });
    authService.register.mockResolvedValue({ ok: false, error: 'EMAIL_TAKEN' });

    for (let i = 0; i < 6; i += 1) {
      expect((await post(app, REGISTER, credentials, 'https://evil.example')).status).toBe(403);
    }
    expect((await post(app, REGISTER, credentials)).status).toBe(409);
  });

  it('con TRUST_PROXY=false se ignora X-Forwarded-For: no se esquiva el límite cambiando de IP', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService } = setup({ rateLimits: limits, trustProxy: false });
    authService.register.mockResolvedValue({ ok: false, error: 'EMAIL_TAKEN' });

    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      statuses.push(
        (await post(app, REGISTER, credentials).set('X-Forwarded-For', `203.0.113.${i + 1}`))
          .status,
      );
    }

    expect(statuses).toEqual([409, 409, 429, 429]);
  });

  it('con TRUST_PROXY=1 cada IP real tiene su propio cupo', async () => {
    const { app, authService } = setup({ rateLimits: limits, trustProxy: 1 });
    authService.register.mockResolvedValue({ ok: false, error: 'EMAIL_TAKEN' });
    const from = (ip: string) => post(app, REGISTER, credentials).set('X-Forwarded-For', ip);

    expect([(await from('203.0.113.1')).status, (await from('203.0.113.1')).status]).toEqual([
      409, 409,
    ]);
    expect((await from('203.0.113.1')).status).toBe(429);
    expect((await from('203.0.113.2')).status).toBe(409);
  });

  it('el registro de login_failed y rate_limited usa la IP que calcula Express (con TRUST_PROXY=1, la reenviada)', async () => {
    const { app, authService, lines } = setup({ rateLimits: limits, trustProxy: 1 });
    authService.login.mockResolvedValue({ ok: false, error: 'INVALID_CREDENTIALS' });
    const attempt = () => post(app, LOGIN, credentials).set('X-Forwarded-For', '198.51.100.9');

    await attempt();
    await attempt();
    await attempt();

    const events = lines.map((line) => JSON.parse(line));
    expect(events.map((entry) => entry.event)).toEqual([
      'login_failed',
      'login_failed',
      'rate_limited',
    ]);
    expect(events[0].ip).toBe('198.51.100.9');
    expect(events[2]).toMatchObject({ limiter: 'login_email_ip', ip: '198.51.100.9' });
    expect(events[2].emailId).toBe(testEmailLogId('ana@example.com'));
    expect(lines.join('\n')).not.toContain('ana@example.com');
  });
});

describe('registro de seguridad de las rutas de sesión', () => {
  it('ningún flujo deja contraseñas, cookies, tokens, identificadores de sesión ni correos en los logs', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService, lines } = setup();
    const sessionId = generateSessionId();
    const csrfToken = generateCsrfToken();
    const { result, session } = loginOk();

    authService.login.mockResolvedValueOnce(result);
    await post(app, LOGIN, credentials).set('Cookie', `${COOKIE}=${sessionId}`);
    authService.login.mockResolvedValueOnce({ ok: false, error: 'INVALID_CREDENTIALS' });
    await post(app, LOGIN, { email: 'luis@example.com', password: 'otra-clave-secreta' });
    authService.resolveSession.mockResolvedValue({
      user: USER,
      csrfToken,
      expiresAt: new Date(Date.now() + DAY_MS),
    });
    await request(app)
      .post(LOGOUT)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Cookie', `${COOKIE}=${sessionId}`)
      .set('X-CSRF-Token', 'token-csrf-incorrecto-secreto');
    await request(app)
      .post(LOGOUT)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Cookie', `${COOKIE}=${sessionId}`)
      .set('X-CSRF-Token', csrfToken);
    await post(app, LOGIN, credentials, 'https://evil.example');

    const everything = [
      ...lines,
      ...consoleLog.mock.calls.flat().map(String),
      ...consoleWarn.mock.calls.flat().map(String),
      ...consoleError.mock.calls.flat().map(String),
    ].join('\n');
    for (const secret of [
      PASSWORD,
      'otra-clave-secreta',
      sessionId,
      session.sessionId,
      session.csrfToken,
      csrfToken,
      'token-csrf-incorrecto-secreto',
      'ana@example.com',
      'luis@example.com',
      'dogapp_sid',
    ]) {
      expect(everything).not.toContain(secret);
    }
    expect(lines.map((line) => JSON.parse(line).event)).toEqual([
      'login_succeeded',
      'login_failed',
      'csrf_rejected',
      'logout_succeeded',
      'origin_rejected',
    ]);
  });
});

describe('una petición rechazada ANTES del servicio nunca revoca la sesión que trae', () => {
  const previous = generateSessionId();
  const withCookie = (req: request.Test) => req.set('Cookie', `${COOKIE}=${previous}`);

  it('validación (400), Origin (403), tipo de contenido (415) y JSON roto (400) en login y registro', async () => {
    const { app, authService } = setup();

    for (const path of [LOGIN, REGISTER]) {
      const invalidBody = await withCookie(post(app, path, { email: 'mal', password: 'x' }));
      const badOrigin = await withCookie(post(app, path, credentials, 'https://evil.example'));
      const noOrigin = await withCookie(post(app, path, credentials, null));
      const wrongType = await withCookie(
        request(app)
          .post(path)
          .set('Origin', TEST_APP_ORIGIN)
          .set('Content-Type', 'text/plain')
          .send(JSON.stringify(credentials)),
      );
      const brokenJson = await withCookie(post(app, path, '{"email": '));

      expect(
        [invalidBody, badOrigin, noOrigin, wrongType, brokenJson].map(
          (response) => response.status,
        ),
      ).toEqual([400, 403, 403, 415, 400]);
    }

    expect(authService.logout).not.toHaveBeenCalled();
    expect(authService.login).not.toHaveBeenCalled();
    expect(authService.register).not.toHaveBeenCalled();
  });

  it('límite de peticiones agotado (429): no se revoca nada ni se llama al servicio', async () => {
    const { app, authService } = setup({
      rateLimits: {
        ...unlimitedRateLimits,
        registerPerIp: { windowMs: 3_600_000, limit: 1 },
        loginPerIp: { windowMs: 3_600_000, limit: 1 },
        loginFailuresPerEmailIp: { windowMs: 3_600_000, limit: 100 },
      },
    });

    for (const path of [LOGIN, REGISTER]) {
      await post(app, path, { email: 'mal', password: 'x' }); // consume el cupo (400)
      const limited = await withCookie(post(app, path, credentials));
      expect(limited.status).toBe(429);
    }

    expect(authService.logout).not.toHaveBeenCalled();
    expect(authService.login).not.toHaveBeenCalled();
    expect(authService.register).not.toHaveBeenCalled();
  });

  it('fallo interno del servicio (500): no se revoca y no se emite cookie nueva', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService } = setup();
    authService.login.mockRejectedValue(new Error('base de datos caída'));
    authService.register.mockRejectedValue(new Error('base de datos caída'));

    const login = await withCookie(post(app, LOGIN, credentials));
    const register = await withCookie(post(app, REGISTER, credentials));

    expect([login.status, register.status]).toEqual([500, 500]);
    expect(getSetCookies(login.headers)).toEqual([]);
    expect(getSetCookies(register.headers)).toEqual([]);
    expect(authService.logout).not.toHaveBeenCalled();
  });

  it('login con credenciales inválidas (401): tampoco se revoca ni se toca la cookie', async () => {
    const { app, authService } = setup();
    authService.login.mockResolvedValue({ ok: false, error: 'INVALID_CREDENTIALS' });

    const response = await withCookie(post(app, LOGIN, credentials));

    expect(response.status).toBe(401);
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(authService.logout).not.toHaveBeenCalled();
  });
});
