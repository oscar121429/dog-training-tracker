import {
  apiErrorResponseSchema,
  registerResponseSchema,
  type RegisterRequest,
} from '@dog-training/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService, RegisterResult } from '../auth/authService.js';
import type { VerificationService } from '../auth/verificationService.js';
import { generateVerificationToken } from '../auth/verificationTokens.js';
import { buildHttpConfig } from '../config/http.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import type { RateLimitSettings } from '../middleware/rateLimit.js';
import { getSetCookies } from '../testing/setCookie.js';
import { TEST_APP_ORIGIN, testAppDeps, unlimitedRateLimits } from '../testing/testApp.js';

const USER_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const PASSWORD = 'una-clave-larga-123';
const REGISTER = '/api/auth/register';

const okResult = (): { result: RegisterResult; token: string } => {
  const token = generateVerificationToken();
  return {
    result: {
      ok: true,
      user: { id: USER_ID, email: 'ana@example.com' },
      verificationToken: token,
    },
    token,
  };
};

const setup = (
  options: {
    appOrigin?: string;
    registrationOpen?: boolean;
    rateLimits?: RateLimitSettings;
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
  const verificationService = {
    deliver: vi.fn<VerificationService['deliver']>().mockResolvedValue({ delivered: true }),
    requestResend: vi.fn<VerificationService['requestResend']>(),
    verify: vi.fn<VerificationService['verify']>(),
    drain: vi.fn<VerificationService['drain']>().mockResolvedValue(undefined),
  };
  const httpConfig = buildHttpConfig({
    APP_ORIGIN: options.appOrigin ?? TEST_APP_ORIGIN,
    REGISTRATION_OPEN: options.registrationOpen ?? true,
  });
  const app = createApp(
    testAppDeps({
      checkDatabase: async () => true,
      authService,
      verificationService,
      httpConfig,
      securityLogger,
      ...(options.rateLimits ? { rateLimits: options.rateLimits } : {}),
    }),
  );
  return { app, authService, verificationService, lines, origin: httpConfig.appOrigin };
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
  it('responde 201 con el usuario y emailSent, validado con el esquema compartido', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValue(okResult().result);

    const response = await register(app, validBody);

    expect(response.status).toBe(201);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(registerResponseSchema.parse(response.body)).toEqual({
      user: { id: USER_ID, email: 'ana@example.com' },
      emailSent: true,
    });
  });

  it('NO crea sesión: ninguna cookie y ningún token CSRF', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValue(okResult().result);

    const response = await register(app, validBody);

    expect(getSetCookies(response.headers)).toEqual([]);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.body).not.toHaveProperty('csrfToken');
    expect(authService.login).not.toHaveBeenCalled();
    expect(authService.resolveSession).not.toHaveBeenCalled();
  });

  it('llama al servicio una vez con los datos validados y normalizados', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValue(okResult().result);

    await register(app, { email: '  ANA@Example.COM ', password: PASSWORD });

    expect(authService.register).toHaveBeenCalledTimes(1);
    const input: RegisterRequest | undefined = authService.register.mock.calls[0]?.[0];
    expect(input).toEqual({ email: 'ana@example.com', password: PASSWORD });
  });

  it('envía el correo de verificación con el token creado por el servicio, y solo después del registro', async () => {
    const { app, authService, verificationService } = setup();
    const { result, token } = okResult();
    authService.register.mockResolvedValue(result);

    await register(app, validBody);

    expect(verificationService.deliver).toHaveBeenCalledExactlyOnceWith({
      userId: USER_ID,
      email: 'ana@example.com',
      token,
    });
  });

  it('el token de verificación NO aparece en el cuerpo, en las cabeceras ni en los registros', async () => {
    const { app, authService, lines } = setup();
    const { result, token } = okResult();
    authService.register.mockResolvedValue(result);

    const response = await register(app, validBody);

    const everything = JSON.stringify({ body: response.body, headers: response.headers, lines });
    expect(everything).not.toContain(token);
    expect(everything).not.toMatch(/verificationToken|verify-email/i);
    expect(Object.keys(response.body).sort()).toEqual(['emailSent', 'user']);
  });

  it('si el correo no se pudo enviar, la cuenta sigue creada: 201 con emailSent=false', async () => {
    const { app, authService, verificationService } = setup();
    authService.register.mockResolvedValue(okResult().result);
    verificationService.deliver.mockResolvedValue({ delivered: false });

    const response = await register(app, validBody);

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      user: { id: USER_ID, email: 'ana@example.com' },
      emailSent: false,
    });
    expect(getSetCookies(response.headers)).toEqual([]);
  });

  it('aunque el envío lanzara una excepción (no debería), el registro ya hecho no se pierde: 201 con emailSent=false', async () => {
    const { app, authService, verificationService } = setup();
    authService.register.mockResolvedValue(okResult().result);
    verificationService.deliver.mockRejectedValue(new Error('fallo inesperado'));

    const response = await register(app, validBody);

    expect(response.status).toBe(201);
    expect(response.body.emailSent).toBe(false);
  });

  it('las respuestas llevan Cache-Control: no-store y las cabeceras de seguridad de la API', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValue(okResult().result);

    const { headers } = await register(app, validBody);

    expect(headers['cache-control']).toBe('no-store');
    expect(headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'");
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-powered-by']).toBeUndefined();
  });

  it('una cookie de sesión previa del cliente se ignora: no se toca la sesión ni se emite cookie', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValue(okResult().result);

    const response = await register(app, validBody).set('Cookie', `dogapp_sid=${'A'.repeat(43)}`);

    expect(response.status).toBe(201);
    expect(authService.register.mock.calls[0]).toHaveLength(1);
    expect(authService.logout).not.toHaveBeenCalled();
    expect(getSetCookies(response.headers)).toEqual([]);
  });

  it('con la web en https no cambia nada: tampoco hay cookie', async () => {
    const origin = 'https://app.example.com';
    const { app, authService } = setup({ appOrigin: origin });
    authService.register.mockResolvedValue(okResult().result);

    const response = await register(app, validBody, origin);

    expect(response.status).toBe(201);
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(response.headers['strict-transport-security']).toBe('max-age=15552000');
  });
});

describe('POST /api/auth/register: resultados de negocio', () => {
  it('correo duplicado: 409 EMAIL_TAKEN, sin correo de verificación ni cookie', async () => {
    const { app, authService, verificationService } = setup();
    authService.register.mockResolvedValue({ ok: false, error: 'EMAIL_TAKEN' });

    const response = await register(app, validBody);

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: { code: 'EMAIL_TAKEN', message: 'Ya existe una cuenta con ese correo' },
    });
    expect(apiErrorResponseSchema.safeParse(response.body).success).toBe(true);
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(verificationService.deliver).not.toHaveBeenCalled();
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('contraseña común: 400 PASSWORD_TOO_COMMON, sin correo de verificación ni cookie', async () => {
    const { app, authService, verificationService } = setup();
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
    expect(verificationService.deliver).not.toHaveBeenCalled();
    expect(JSON.stringify(response.body)).not.toContain(PASSWORD);
  });

  it('fallo interno del servicio: 500 genérico, sin correo, sin cookie y sin detalles', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService, verificationService } = setup();
    authService.register.mockRejectedValue(
      new Error('connection refused postgresql://usuario:clave-secreta@db.interno/base'),
    );

    const response = await register(app, validBody);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(verificationService.deliver).not.toHaveBeenCalled();
    expect(JSON.stringify(response.body)).not.toMatch(/clave-secreta|db\.interno|postgresql/);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(consoleError).toHaveBeenCalled();
  });
});

describe('POST /api/auth/register: protecciones previas al servicio', () => {
  it.each([
    ['sin cabecera Origin', undefined],
    ['Origin: null', 'null'],
    ['otro origen', 'https://evil.example'],
    ['otro puerto', 'http://localhost:5174'],
    ['con barra final', 'http://localhost:5173/'],
  ])('%s: 403 ORIGIN_NOT_ALLOWED y el servicio no se invoca', async (_name, origin) => {
    const { app, authService, verificationService } = setup();
    const req = request(app)
      .post(REGISTER)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(validBody));

    const response = await (origin === undefined ? req : req.set('Origin', origin));

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    expect(authService.register).not.toHaveBeenCalled();
    expect(verificationService.deliver).not.toHaveBeenCalled();
    expect(response.headers['cache-control']).toBe('no-store');
  });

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
    },
  );

  it('acepta application/json con charset', async () => {
    const { app, authService } = setup();
    authService.register.mockResolvedValue(okResult().result);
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
    ['campo emailVerified', { ...validBody, emailVerified: true }],
    ['un array', [validBody]],
  ])('%s: 400 VALIDATION_ERROR y el servicio no se invoca', async (_name, body) => {
    const { app, authService } = setup();

    const response = await register(app, body);

    expect(response.status).toBe(400);
    const parsed = apiErrorResponseSchema.parse(response.body);
    expect(parsed.error.code).toBe('VALIDATION_ERROR');
    expect(parsed.error.details?.length).toBeGreaterThan(0);
    expect(authService.register).not.toHaveBeenCalled();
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

    for (const response of [getRegister, unknownPost, unknownGet]) {
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
    }
  });
});

describe('POST /api/auth/register: registro de seguridad', () => {
  it('registra eventos con lista blanca y nunca contraseñas, tokens, enlaces ni el correo', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService, lines } = setup();
    const { result, token } = okResult();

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
      token,
      'cookie-secreta-previa',
      'dogapp_sid',
      'ana@example.com',
      'verify-email',
      'argon2',
    ]) {
      expect(everything).not.toContain(secret);
    }
  });
});

describe('POST /api/auth/register: registro cerrado (REGISTRATION_OPEN)', () => {
  it('con la configuración por defecto (variable ausente) el registro está cerrado', async () => {
    const authService = {
      register: vi.fn<AuthService['register']>(),
      login: vi.fn<AuthService['login']>(),
      logout: vi.fn<AuthService['logout']>(),
      resolveSession: vi.fn<AuthService['resolveSession']>(),
    };
    const app = createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService,
        httpConfig: buildHttpConfig({ APP_ORIGIN: TEST_APP_ORIGIN }),
      }),
    );

    const response = await register(app, validBody);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('REGISTRATION_CLOSED');
    expect(authService.register).not.toHaveBeenCalled();
  });

  it('cerrado: 403 REGISTRATION_CLOSED con el formato de error, sin servicio, correo ni cookie', async () => {
    const { app, authService, verificationService } = setup({ registrationOpen: false });

    const response = await register(app, validBody);

    expect(response.status).toBe(403);
    expect(apiErrorResponseSchema.parse(response.body)).toEqual({
      error: {
        code: 'REGISTRATION_CLOSED',
        message: 'La creación de cuentas no está disponible temporalmente',
      },
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(authService.register).not.toHaveBeenCalled();
    expect(verificationService.deliver).not.toHaveBeenCalled();
  });

  it('cerrado: se rechaza antes de analizar el cuerpo (inválido, sin Content-Type o enorme)', async () => {
    const { app, authService } = setup({ registrationOpen: false });

    for (const send of [
      register(app, { email: 'x', password: 'corta' }),
      request(app).post(REGISTER).set('Origin', TEST_APP_ORIGIN).send('no es json'),
      request(app)
        .post(REGISTER)
        .set('Origin', TEST_APP_ORIGIN)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ email: 'ana@example.com', password: 'a'.repeat(200_000) })),
    ]) {
      const response = await send;
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('REGISTRATION_CLOSED');
    }
    expect(authService.register).not.toHaveBeenCalled();
  });

  it('cerrado: una petición rechazada NO consume el límite de registros', async () => {
    const { app, authService } = setup({
      registrationOpen: false,
      rateLimits: { ...unlimitedRateLimits, registerPerIp: { windowMs: 60_000, limit: 1 } },
    });

    // Con límite 1, la segunda petición ya sería un 429 si las rechazadas consumieran cupo.
    for (let i = 0; i < 4; i += 1) {
      const response = await register(app, validBody);
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('REGISTRATION_CLOSED');
    }
    expect(authService.register).not.toHaveBeenCalled();
  });

  it('abierto: el límite de registros sigue funcionando (429 al superarlo)', async () => {
    const { app, authService } = setup({
      registrationOpen: true,
      rateLimits: { ...unlimitedRateLimits, registerPerIp: { windowMs: 60_000, limit: 1 } },
    });
    authService.register.mockResolvedValue(okResult().result);

    expect((await register(app, validBody)).status).toBe(201);
    const limited = await register(app, validBody);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });

  it('abierto (REGISTRATION_OPEN=true): el registro funciona', async () => {
    const { app, authService } = setup({ registrationOpen: true });
    authService.register.mockResolvedValue(okResult().result);

    const response = await register(app, validBody);

    expect(response.status).toBe(201);
    expect(authService.register).toHaveBeenCalledTimes(1);
  });

  it('el Origin se comprueba ANTES que el cierre: un origen ajeno recibe ORIGIN_NOT_ALLOWED', async () => {
    const { app } = setup({ registrationOpen: false });

    const response = await register(app, validBody, 'https://evil.example');

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('no afecta a login, reenvío ni verificación de correo, ni a la sesión', async () => {
    const { app, authService, verificationService } = setup({ registrationOpen: false });
    authService.login.mockResolvedValue({ ok: false, error: 'INVALID_CREDENTIALS' });
    verificationService.verify.mockResolvedValue({ ok: false, error: 'INVALID_TOKEN' });

    const login = await request(app)
      .post('/api/auth/login')
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(validBody));
    expect(login.status).toBe(401);
    expect(login.body.error.code).toBe('INVALID_CREDENTIALS');

    const resend = await request(app)
      .post('/api/auth/verification/resend')
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'ana@example.com' }));
    expect(resend.status).toBe(202);
    expect(verificationService.requestResend).toHaveBeenCalledTimes(1);

    const verify = await request(app)
      .post('/api/auth/verify-email')
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ token: 'x' }));
    expect(verify.body.error?.code).not.toBe('REGISTRATION_CLOSED');

    expect((await request(app).get('/api/auth/session')).status).toBe(401);
  });

  it('registra solo register_closed con la lista blanca: sin correo, contraseña ni cuerpo', async () => {
    const { app, lines } = setup({ registrationOpen: false });

    await register(app, { email: 'secreto@example.com', password: 'clave-super-secreta-1' });

    const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: 'warn',
      event: 'register_closed',
      method: 'POST',
      path: REGISTER,
      status: 403,
    });
    const everything = lines.join('\n');
    expect(everything).not.toContain('secreto@example.com');
    expect(everything).not.toContain('clave-super-secreta-1');
  });
});
