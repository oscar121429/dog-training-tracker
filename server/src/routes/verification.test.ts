import {
  apiErrorResponseSchema,
  resendVerificationResponseSchema,
  verifyEmailResponseSchema,
} from '@dog-training/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { VerificationService } from '../auth/verificationService.js';
import { generateVerificationToken } from '../auth/verificationTokens.js';
import { buildHttpConfig } from '../config/http.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import type { RateLimitSettings } from '../middleware/rateLimit.js';
import { getSetCookies } from '../testing/setCookie.js';
import {
  TEST_APP_ORIGIN,
  testAppDeps,
  testEmailLogId,
  unlimitedRateLimits,
} from '../testing/testApp.js';

const USER_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const VERIFY = '/api/auth/verify-email';
const RESEND = '/api/auth/verification/resend';
const INVALID_TOKEN_ERROR = {
  error: {
    code: 'INVALID_VERIFICATION_TOKEN',
    message: 'El enlace de verificación no es válido, ha caducado o ya se ha utilizado',
  },
};

const setup = (options: { rateLimits?: RateLimitSettings; trustProxy?: false | number } = {}) => {
  const lines: string[] = [];
  const securityLogger = createSecurityLogger({
    info: (line) => lines.push(line),
    warn: (line) => lines.push(line),
  });
  const verificationService = {
    deliver: vi.fn<VerificationService['deliver']>().mockResolvedValue({ delivered: true }),
    requestResend: vi.fn<VerificationService['requestResend']>(),
    verify: vi.fn<VerificationService['verify']>(),
    drain: vi.fn<VerificationService['drain']>().mockResolvedValue(undefined),
  };
  const app = createApp(
    testAppDeps({
      checkDatabase: async () => true,
      verificationService,
      httpConfig: buildHttpConfig({
        APP_ORIGIN: TEST_APP_ORIGIN,
        TRUST_PROXY: options.trustProxy ?? false,
        REGISTRATION_OPEN: true,
      }),
      securityLogger,
      rateLimits: options.rateLimits ?? unlimitedRateLimits,
    }),
  );
  return { app, verificationService, lines };
};

type App = ReturnType<typeof setup>['app'];

const post = (app: App, path: string, body: unknown, origin: string | null = TEST_APP_ORIGIN) => {
  const req = request(app).post(path).set('Content-Type', 'application/json');
  return (origin === null ? req : req.set('Origin', origin)).send(
    typeof body === 'string' ? body : JSON.stringify(body),
  );
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/auth/verify-email', () => {
  it('token válido: 200 { verified: true }, sin cookie ni sesión, con no-store', async () => {
    const { app, verificationService } = setup();
    verificationService.verify.mockResolvedValue({ ok: true, userId: USER_ID });
    const token = generateVerificationToken();

    const response = await post(app, VERIFY, { token });

    expect(response.status).toBe(200);
    expect(verifyEmailResponseSchema.parse(response.body)).toEqual({ verified: true });
    expect(verificationService.verify).toHaveBeenCalledExactlyOnceWith(token);
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('la respuesta no contiene el token ni el identificador del usuario', async () => {
    const { app, verificationService } = setup();
    verificationService.verify.mockResolvedValue({ ok: true, userId: USER_ID });
    const token = generateVerificationToken();

    const response = await post(app, VERIFY, { token });

    const text = JSON.stringify({ body: response.body, headers: response.headers });
    expect(text).not.toContain(token);
    expect(text).not.toContain(USER_ID);
  });

  it('registra email_verified con el usuario, sin token', async () => {
    const { app, verificationService, lines } = setup();
    verificationService.verify.mockResolvedValue({ ok: true, userId: USER_ID });
    const token = generateVerificationToken();

    await post(app, VERIFY, { token });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      event: 'email_verified',
      level: 'info',
      status: 200,
      userId: USER_ID,
    });
    expect(lines[0]).not.toContain(token);
  });

  it('enlace inválido, caducado, ya usado o invalidado: 400 INVALID_VERIFICATION_TOKEN, siempre el mismo', async () => {
    const { app, verificationService } = setup();
    verificationService.verify.mockResolvedValue({ ok: false, error: 'INVALID_TOKEN' });

    const first = await post(app, VERIFY, { token: generateVerificationToken() });
    const second = await post(app, VERIFY, { token: 'A'.repeat(43) });

    for (const response of [first, second]) {
      expect(response.status).toBe(400);
      expect(response.body).toEqual(INVALID_TOKEN_ERROR);
      expect(apiErrorResponseSchema.safeParse(response.body).success).toBe(true);
      expect(getSetCookies(response.headers)).toEqual([]);
    }
    expect(first.text).toBe(second.text);
  });

  it('un token rechazado se registra como verification_token_rejected sin el token', async () => {
    const { app, verificationService, lines } = setup();
    verificationService.verify.mockResolvedValue({ ok: false, error: 'INVALID_TOKEN' });
    const token = generateVerificationToken();

    await post(app, VERIFY, { token });

    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      event: 'verification_token_rejected',
      level: 'warn',
      status: 400,
    });
    expect(lines[0]).not.toContain(token);
  });

  it.each([
    ['sin cuerpo', {}],
    ['sin token', { otro: 'x' }],
    ['token vacío', { token: '' }],
    ['token que no es texto', { token: 123 }],
    ['token nulo', { token: null }],
    ['token enorme', { token: 'a'.repeat(201) }],
    ['campo desconocido', { token: 'A'.repeat(43), userId: USER_ID }],
    ['un array', [{ token: 'A'.repeat(43) }]],
  ])('%s: 400 VALIDATION_ERROR y el servicio no se invoca', async (_name, body) => {
    const { app, verificationService } = setup();

    const response = await post(app, VERIFY, body);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(verificationService.verify).not.toHaveBeenCalled();
  });

  it('el token enviado nunca se refleja en los errores de validación', async () => {
    const { app } = setup();
    const secret = 'token-secreto-'.repeat(20);
    const response = await post(app, VERIFY, { token: secret });
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).not.toContain('token-secreto');
  });

  it('NO se puede consumir por GET (los escáneres de enlaces no lo gastan): 404 y el servicio no se invoca', async () => {
    const { app, verificationService } = setup();
    const token = generateVerificationToken();

    const byQuery = await request(app).get(`${VERIFY}?token=${token}`);
    const byPath = await request(app).get(`${VERIFY}/${token}`);
    const head = await request(app).head(`${VERIFY}?token=${token}`);

    for (const response of [byQuery, byPath, head]) expect(response.status).toBe(404);
    expect(verificationService.verify).not.toHaveBeenCalled();
  });

  it('el token solo se acepta en el cuerpo: no por la cadena de consulta ni por cabecera', async () => {
    const { app, verificationService } = setup();
    const token = generateVerificationToken();

    const byQuery = await post(app, `${VERIFY}?token=${token}`, {});
    const byHeader = await post(app, VERIFY, {}).set('X-Verification-Token', token);

    expect(byQuery.status).toBe(400);
    expect(byHeader.status).toBe(400);
    expect(verificationService.verify).not.toHaveBeenCalled();
  });

  it.each([
    ['sin Origin', null],
    ['Origin null', 'null'],
    ['otro origen', 'https://evil.example'],
  ])('%s: 403 y el servicio no se invoca', async (_name, origin) => {
    const { app, verificationService } = setup();
    const response = await post(app, VERIFY, { token: generateVerificationToken() }, origin);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    expect(verificationService.verify).not.toHaveBeenCalled();
  });

  it('Content-Type distinto de JSON: 415', async () => {
    const { app, verificationService } = setup();
    const response = await request(app)
      .post(VERIFY)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(`token=${generateVerificationToken()}`);
    expect(response.status).toBe(415);
    expect(verificationService.verify).not.toHaveBeenCalled();
  });

  it('JSON mal formado: 400 INVALID_JSON', async () => {
    const { app, verificationService } = setup();
    const response = await post(app, VERIFY, '{"token": ');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_JSON');
    expect(verificationService.verify).not.toHaveBeenCalled();
  });

  it('un fallo interno: 500 genérico, sin detalles', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, verificationService } = setup();
    verificationService.verify.mockRejectedValue(new Error('postgresql://u:clave@db caída'));

    const response = await post(app, VERIFY, { token: generateVerificationToken() });

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
    expect(JSON.stringify(response.body)).not.toContain('clave');
  });

  it('límite por IP: tras 2 peticiones (valor de prueba), 429 genérico y el servicio no se invoca', async () => {
    const { app, verificationService } = setup({
      rateLimits: { ...unlimitedRateLimits, verifyPerIp: { windowMs: 3_600_000, limit: 2 } },
    });
    verificationService.verify.mockResolvedValue({ ok: false, error: 'INVALID_TOKEN' });

    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      statuses.push((await post(app, VERIFY, { token: generateVerificationToken() })).status);
    }

    expect(statuses).toEqual([400, 400, 429, 429]);
    expect(verificationService.verify).toHaveBeenCalledTimes(2);
  });
});

describe('POST /api/auth/verification/resend', () => {
  it('202 { status: "accepted" } y pide el reenvío con el correo normalizado', async () => {
    const { app, verificationService } = setup();

    const response = await post(app, RESEND, { email: '  ANA@Example.COM ' });

    expect(response.status).toBe(202);
    expect(resendVerificationResponseSchema.parse(response.body)).toEqual({ status: 'accepted' });
    expect(verificationService.requestResend).toHaveBeenCalledExactlyOnceWith('ana@example.com');
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('la respuesta es BYTE A BYTE la misma para cualquier correo (no revela si hay cuenta)', async () => {
    const { app } = setup();

    const registered = await post(app, RESEND, { email: 'ana@example.com' });
    const unknown = await post(app, RESEND, { email: 'nadie-conocido@example.org' });

    const comparable = (r: typeof registered) => ({
      status: r.status,
      text: r.text,
      headers: Object.fromEntries(
        Object.entries(r.headers).filter(([name]) => !['date', 'ratelimit'].includes(name)),
      ),
    });
    expect(comparable(registered)).toEqual(comparable(unknown));
  });

  it('responde sin esperar al trabajo: el servicio lo hace en segundo plano (requestResend es síncrono y no devuelve nada)', async () => {
    const { app, verificationService } = setup();
    verificationService.requestResend.mockImplementation(() => undefined);

    const response = await post(app, RESEND, { email: 'ana@example.com' });

    expect(response.status).toBe(202);
    expect(verificationService.requestResend).toHaveReturnedWith(undefined);
  });

  it.each([
    ['sin correo', {}],
    ['correo inválido', { email: 'no-es-un-correo' }],
    ['correo vacío', { email: '' }],
    ['correo que no es texto', { email: 42 }],
    ['campo desconocido', { email: 'ana@example.com', userId: USER_ID }],
    ['un array', ['ana@example.com']],
  ])('%s: 400 VALIDATION_ERROR y no se pide ningún reenvío', async (_name, body) => {
    const { app, verificationService } = setup();

    const response = await post(app, RESEND, body);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(verificationService.requestResend).not.toHaveBeenCalled();
  });

  it.each([
    ['sin Origin', null],
    ['Origin null', 'null'],
    ['otro origen', 'https://evil.example'],
  ])('%s: 403 y no se pide ningún reenvío', async (_name, origin) => {
    const { app, verificationService } = setup();
    const response = await post(app, RESEND, { email: 'ana@example.com' }, origin);
    expect(response.status).toBe(403);
    expect(verificationService.requestResend).not.toHaveBeenCalled();
  });

  it('Content-Type distinto de JSON: 415', async () => {
    const { app, verificationService } = setup();
    const response = await request(app)
      .post(RESEND)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'text/plain')
      .send('ana@example.com');
    expect(response.status).toBe(415);
    expect(verificationService.requestResend).not.toHaveBeenCalled();
  });

  it('por correo + IP cuenta todas las peticiones: la 3.ª (valor de prueba) es 429 aunque las anteriores fueran 202', async () => {
    const { app, verificationService } = setup({
      rateLimits: { ...unlimitedRateLimits, resendPerEmailIp: { windowMs: 3_600_000, limit: 2 } },
    });
    const email = { email: 'ana@example.com' };

    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await post(app, RESEND, email)).status);

    expect(statuses).toEqual([202, 202, 429, 429]);
    expect(verificationService.requestResend).toHaveBeenCalledTimes(2);
    // Otro correo desde la misma IP todavía puede pedirlo.
    expect((await post(app, RESEND, { email: 'luis@example.com' })).status).toBe(202);
  });

  it('por IP: tras el límite, 429 con Retry-After para cualquier correo', async () => {
    const { app, verificationService } = setup({
      rateLimits: { ...unlimitedRateLimits, resendPerIp: { windowMs: 3_600_000, limit: 2 } },
    });

    await post(app, RESEND, { email: 'a@example.com' });
    await post(app, RESEND, { email: 'b@example.com' });
    const limited = await post(app, RESEND, { email: 'c@example.com' });

    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(verificationService.requestResend).toHaveBeenCalledTimes(2);
  });

  it('el límite 429 se registra con el identificador HMAC del correo, nunca el correo, y con la IP', async () => {
    const { app, lines } = setup({
      rateLimits: { ...unlimitedRateLimits, resendPerEmailIp: { windowMs: 3_600_000, limit: 1 } },
    });
    await post(app, RESEND, { email: 'ana@example.com' });
    await post(app, RESEND, { email: 'ana@example.com' });

    const entry = JSON.parse(lines[0] ?? '');
    expect(entry).toMatchObject({
      event: 'rate_limited',
      limiter: 'resend_email_ip',
      emailId: testEmailLogId('ana@example.com'),
    });
    expect(entry.ip).toMatch(/127\.0\.0\.1$/);
    expect(lines.join('\n')).not.toContain('ana@example.com');
  });

  it('el registro de seguridad no contiene el correo en ningún caso', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { app, lines } = setup();

    await post(app, RESEND, { email: 'ana@example.com' });
    await post(app, RESEND, { email: 'mal' });
    await post(app, RESEND, { email: 'ana@example.com' }, 'https://evil.example');

    const everything = [
      ...lines,
      ...consoleLog.mock.calls.flat().map(String),
      ...consoleWarn.mock.calls.flat().map(String),
    ].join('\n');
    expect(everything).not.toContain('ana@example.com');
  });
});
