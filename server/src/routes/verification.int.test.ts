import {
  authSessionResponseSchema,
  resendVerificationResponseSchema,
  verifyEmailResponseSchema,
} from '@dog-training/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { createPostgresAuthService } from '../auth/postgresAuthService.js';
import { createPostgresVerificationService } from '../auth/postgresVerificationService.js';
import { generateSessionId, hashSessionId } from '../auth/sessionTokens.js';
import type { VerificationService } from '../auth/verificationService.js';
import { VERIFICATION_TOKEN_TTL_SECONDS } from '../auth/verificationPolicy.js';
import { generateVerificationToken } from '../auth/verificationTokens.js';
import { buildHttpConfig } from '../config/http.js';
import type { EmailMessage, Mailer, SendEmailResult } from '../email/mailer.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import type { RateLimitSettings } from '../middleware/rateLimit.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { getSetCookies } from '../testing/setCookie.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { TEST_APP_ORIGIN, testAppDeps, unlimitedRateLimits } from '../testing/testApp.js';

const PASSWORD = 'una-clave-larga-123';
const OTHER_PASSWORD = 'otra-clave-larga-456';
const COOKIE = 'dogapp_sid';
const MINUTE = 60;
const HOUR = 60 * MINUTE;

// Argon2id real (64 MiB, 3 pasadas): ~80 ms por registro o login. El proveedor de correo es SIEMPRE
// simulado: ningún test envía correos reales ni usa credenciales.
describe('verificación de correo por HTTP con PostgreSQL de pruebas', () => {
  let pool: pg.Pool;
  let auth: AuthService;
  let verification: VerificationService;
  let app: ReturnType<typeof createApp>;
  let mailerResult: SendEmailResult;
  let gate: Promise<void> | undefined;
  const sent: EmailMessage[] = [];
  const logLines: string[] = [];

  const logger = createSecurityLogger({
    info: (line) => logLines.push(line),
    warn: (line) => logLines.push(line),
  });
  const mailer: Mailer = {
    async send(message) {
      sent.push(message);
      if (gate) await gate;
      return mailerResult;
    },
  };

  const buildApp = (
    options: { rateLimits?: RateLimitSettings; trustProxy?: false | number } = {},
  ) =>
    createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService: auth,
        verificationService: verification,
        httpConfig: buildHttpConfig({
          APP_ORIGIN: TEST_APP_ORIGIN,
          TRUST_PROXY: options.trustProxy ?? false,
          REGISTRATION_OPEN: true,
        }),
        securityLogger: logger,
        rateLimits: options.rateLimits ?? unlimitedRateLimits,
      }),
    );

  const json = (target: ReturnType<typeof createApp>, path: string, body: unknown) =>
    request(target)
      .post(path)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));

  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;
  const count = async (table: 'users' | 'sessions' | 'email_verification_tokens', where = 'TRUE') =>
    (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`))[0]?.n ??
    0;
  const isVerified = async (email: string): Promise<boolean> =>
    (
      await rows<{ v: boolean }>(
        'SELECT email_verified_at IS NOT NULL AS v FROM users WHERE email = $1',
        [email],
      )
    )[0]?.v ?? false;

  const tokenOf = (message: EmailMessage | undefined): string => {
    const match = /#token=([A-Za-z0-9_-]{43})/.exec(message?.text ?? '');
    if (!match?.[1]) throw new Error('el correo no contiene un enlace de verificación');
    return match[1];
  };

  // Registra por HTTP y devuelve el token recibido por "correo".
  const register = async (email = 'ana@example.com', password = PASSWORD) => {
    sent.length = 0;
    const response = await json(app, '/api/auth/register', { email, password });
    expect(response.status).toBe(201);
    return { userId: response.body.user.id as string, token: tokenOf(sent[0]) };
  };

  const verify = (token: unknown, target = app) =>
    json(target, '/api/auth/verify-email', { token });
  const resend = (email: string, target = app) =>
    json(target, '/api/auth/verification/resend', { email });
  const login = (email = 'ana@example.com', password = PASSWORD) =>
    json(app, '/api/auth/login', { email, password });

  const ageTokens = async (userId: string, createdAgo: number, expiresIn: number) => {
    await pool.query(
      `UPDATE email_verification_tokens
       SET created_at = now() - make_interval(secs => $2), expires_at = now() + make_interval(secs => $3)
       WHERE user_id = $1 AND consumed_at IS NULL`,
      [userId, createdAgo, expiresIn],
    );
  };

  const comparable = (response: {
    status: number;
    text: string;
    headers: Record<string, unknown>;
  }) => ({
    status: response.status,
    text: response.text,
    headers: Object.fromEntries(
      Object.entries(response.headers).filter(([name]) => !['date', 'ratelimit'].includes(name)),
    ),
  });

  beforeAll(async () => {
    pool = await openTestPool();
    auth = await createPostgresAuthService(pool);
    verification = createPostgresVerificationService(pool, {
      mailer,
      appOrigin: TEST_APP_ORIGIN,
      logger,
    });
    app = buildApp();
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
    sent.length = 0;
    logLines.length = 0;
    mailerResult = { ok: true };
    gate = undefined;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await verification.drain();
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  describe('flujo completo', () => {
    it('registro → correo → confirmación (POST) → login → sesión → logout', async () => {
      const { userId, token } = await register();

      // 1. Antes de verificar no hay acceso.
      const early = await login();
      expect(early.status).toBe(403);
      expect(early.body.error.code).toBe('EMAIL_NOT_VERIFIED');
      expect(getSetCookies(early.headers)).toEqual([]);

      // 2. La persona confirma desde la página intermedia (acción explícita: POST).
      const confirmed = await verify(token);
      expect(confirmed.status).toBe(200);
      expect(verifyEmailResponseSchema.parse(confirmed.body)).toEqual({ verified: true });
      expect(getSetCookies(confirmed.headers)).toEqual([]);
      expect(await isVerified('ana@example.com')).toBe(true);

      // 3. Ahora inicia sesión.
      const session = await login();
      expect(session.status).toBe(200);
      const body = authSessionResponseSchema.parse(session.body);
      expect(body.user).toEqual({ id: userId, email: 'ana@example.com' });
      const cookie = getSetCookies(session.headers)[0];
      expect(cookie?.name).toBe(COOKIE);

      // 4. La sesión funciona y se puede cerrar con CSRF.
      const current = await request(app)
        .get('/api/auth/session')
        .set('Cookie', `${COOKIE}=${cookie?.value}`);
      expect(current.status).toBe(200);
      const logout = await request(app)
        .post('/api/auth/logout')
        .set('Origin', TEST_APP_ORIGIN)
        .set('Cookie', `${COOKIE}=${cookie?.value}`)
        .set('X-CSRF-Token', body.csrfToken);
      expect(logout.status).toBe(204);
    });

    it('una cuenta sin verificar con la contraseña INCORRECTA recibe 401, no 403 (no se revela nada)', async () => {
      await register();

      const wrong = await login('ana@example.com', OTHER_PASSWORD);
      const unknown = await login('nadie@example.com', PASSWORD);

      expect(wrong.status).toBe(401);
      expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(comparable(unknown)).toEqual(comparable(wrong));
      expect(await count('sessions')).toBe(0);
    });

    it('una cuenta sin verificar nunca obtiene sesión por ninguna vía', async () => {
      await register();

      await login();
      await login();

      expect(await count('sessions')).toBe(0);
    });

    it('una sesión que existiera en la base de datos para una cuenta sin verificar NO se resuelve', async () => {
      const { userId } = await register();
      const sessionId = generateSessionId();
      await pool.query(
        `INSERT INTO sessions (id_hash, user_id, csrf_token, expires_at)
         VALUES ($1, $2, 'csrf', now() + interval '30 days')`,
        [hashSessionId(sessionId), userId],
      );

      const response = await request(app)
        .get('/api/auth/session')
        .set('Cookie', `${COOKIE}=${sessionId}`);

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
    });
  });

  describe('POST /api/auth/verify-email', () => {
    it('un token inventado, malformado o vacío: 400 INVALID_VERIFICATION_TOKEN, siempre la misma respuesta', async () => {
      await register();

      const responses = [
        await verify(generateVerificationToken()),
        await verify('A'.repeat(43)),
        await verify('basura'),
      ];

      for (const response of responses) {
        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');
      }
      expect(new Set(responses.map((r) => r.text)).size).toBe(1);
      expect(await isVerified('ana@example.com')).toBe(false);
    });

    it('un token ya usado, uno caducado y uno invalidado por un reenvío dan EXACTAMENTE la misma respuesta que uno desconocido', async () => {
      const used = await register('usado@example.com');
      await verify(used.token);

      const expired = await register('caducado@example.com');
      await ageTokens(expired.userId, VERIFICATION_TOKEN_TTL_SECONDS + HOUR, -60);

      const invalidated = await register('invalidado@example.com');
      await ageTokens(invalidated.userId, 2 * MINUTE, HOUR);
      await resend('invalidado@example.com');
      await verification.drain();

      const unknown = await verify(generateVerificationToken());
      const responses = [
        await verify(used.token),
        await verify(expired.token),
        await verify(invalidated.token),
      ];

      for (const response of responses) {
        expect(response.status).toBe(400);
        expect(response.text).toBe(unknown.text);
      }
      expect(await isVerified('caducado@example.com')).toBe(false);
      expect(await isVerified('invalidado@example.com')).toBe(false);
    });

    it('NO se puede consumir por GET: los escáneres de enlaces no gastan el token, que sigue valiendo', async () => {
      const { token } = await register();

      const byQuery = await request(app).get(`/api/auth/verify-email?token=${token}`);
      const byPath = await request(app).get(`/api/auth/verify-email/${token}`);
      const page = await request(app).get(`/verify-email`);

      expect([byQuery.status, byPath.status, page.status]).toEqual([404, 404, 404]);
      expect(await isVerified('ana@example.com')).toBe(false);
      expect((await verify(token)).status).toBe(200);
    });

    it('CONSUMO CONCURRENTE por HTTP: de 8 confirmaciones simultáneas solo una devuelve 200', async () => {
      const { token } = await register();

      const responses = await Promise.all(Array.from({ length: 8 }, () => verify(token)));

      expect(responses.filter((r) => r.status === 200)).toHaveLength(1);
      expect(responses.filter((r) => r.status === 400)).toHaveLength(7);
      expect(await isVerified('ana@example.com')).toBe(true);
      expect(await count('email_verification_tokens', 'consumed_at IS NOT NULL')).toBe(1);
    });

    it('el token verifica solo a SU usuario (aislamiento entre usuarios)', async () => {
      const ana = await register('ana@example.com');
      await register('luis@example.com', OTHER_PASSWORD);

      await verify(ana.token);

      expect(await isVerified('ana@example.com')).toBe(true);
      expect(await isVerified('luis@example.com')).toBe(false);
      expect((await login('ana@example.com')).status).toBe(200);
      const luis = await login('luis@example.com', OTHER_PASSWORD);
      expect(luis.status).toBe(403);
      expect(luis.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    });

    it('una petición de otro origen no consume el token', async () => {
      const { token } = await register();

      const evil = await request(app)
        .post('/api/auth/verify-email')
        .set('Origin', 'https://evil.example')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ token }));
      const noOrigin = await request(app)
        .post('/api/auth/verify-email')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ token }));
      const wrongType = await request(app)
        .post('/api/auth/verify-email')
        .set('Origin', TEST_APP_ORIGIN)
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .send(`token=${token}`);

      expect([evil.status, noOrigin.status, wrongType.status]).toEqual([403, 403, 415]);
      expect(await isVerified('ana@example.com')).toBe(false);
      expect((await verify(token)).status).toBe(200);
    });

    it('límite por IP: tras el límite 429 y el token NO se consume', async () => {
      const limited = buildApp({
        rateLimits: { ...unlimitedRateLimits, verifyPerIp: { windowMs: 3_600_000, limit: 2 } },
      });
      const { token } = await register();

      await verify(generateVerificationToken(), limited);
      await verify(generateVerificationToken(), limited);
      const blocked = await verify(token, limited);

      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('RATE_LIMITED');
      expect(await isVerified('ana@example.com')).toBe(false);
      expect((await verify(token)).status).toBe(200);
    });

    it('con la base de datos caída: 500 genérico y sin detalles', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const brokenPool = await openTestPool();
      const brokenVerification = createPostgresVerificationService(brokenPool, {
        mailer,
        appOrigin: TEST_APP_ORIGIN,
        logger,
      });
      const brokenApp = createApp(
        testAppDeps({
          checkDatabase: async () => true,
          verificationService: brokenVerification,
          securityLogger: logger,
        }),
      );
      await brokenPool.end();

      const response = await verify(generateVerificationToken(), brokenApp);

      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
      });
    });
  });

  describe('POST /api/auth/verification/resend', () => {
    it('es GENÉRICO: cuenta sin verificar, verificada e inexistente reciben exactamente la misma respuesta 202', async () => {
      const pending = await register('pendiente@example.com');
      await ageTokens(pending.userId, 2 * MINUTE, HOUR);
      const verified = await register('verificada@example.com');
      await verify(verified.token);
      sent.length = 0;

      const forPending = await resend('pendiente@example.com');
      const forVerified = await resend('verificada@example.com');
      const forUnknown = await resend('nadie@example.com');
      await verification.drain();

      for (const response of [forPending, forVerified, forUnknown]) {
        expect(response.status).toBe(202);
        expect(resendVerificationResponseSchema.parse(response.body)).toEqual({
          status: 'accepted',
        });
        expect(getSetCookies(response.headers)).toEqual([]);
      }
      expect(comparable(forPending)).toEqual(comparable(forVerified));
      expect(comparable(forPending)).toEqual(comparable(forUnknown));
      // Solo la cuenta pendiente recibió un correo.
      expect(sent).toHaveLength(1);
      expect(sent[0]?.to).toBe('pendiente@example.com');
    });

    it('responde ANTES de terminar el trabajo: un proveedor lento no retrasa la respuesta (no hay canal de tiempos)', async () => {
      const pending = await register();
      await ageTokens(pending.userId, 2 * MINUTE, HOUR);
      sent.length = 0;
      let release: () => void = () => {};
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });

      const response = await resend('ana@example.com');

      // El proveedor sigue "enviando" (bloqueado), pero la respuesta ya llegó.
      expect(response.status).toBe(202);
      expect(verification).toBeDefined();
      release();
      await verification.drain();
      expect(sent).toHaveLength(1);
    });

    it('INVALIDA los enlaces anteriores: el viejo deja de servir y solo el nuevo verifica', async () => {
      const pending = await register();
      await ageTokens(pending.userId, 2 * MINUTE, HOUR);
      sent.length = 0;

      await resend('ana@example.com');
      await verification.drain();

      const fresh = tokenOf(sent[0]);
      expect(fresh).not.toBe(pending.token);
      expect((await verify(pending.token)).status).toBe(400);
      expect((await verify(fresh)).status).toBe(200);
    });

    it('enfriamiento: un reenvío inmediato tras el registro no envía nada y el primer enlace sigue valiendo', async () => {
      const { token } = await register();
      sent.length = 0;

      const response = await resend('ana@example.com');
      await verification.drain();

      expect(response.status).toBe(202);
      expect(sent).toHaveLength(0);
      expect((await verify(token)).status).toBe(200);
    });

    it('recuperación tras un fallo del proveedor: el registro devuelve emailSent=false y el reenvío funciona', async () => {
      mailerResult = { ok: false, reason: 'provider_error', errorCode: 'application_error' };
      sent.length = 0;
      const registered = await json(app, '/api/auth/register', {
        email: 'ana@example.com',
        password: PASSWORD,
      });
      expect(registered.status).toBe(201);
      expect(registered.body.emailSent).toBe(false);
      const neverDelivered = tokenOf(sent[0]);

      await ageTokens(registered.body.user.id, 2 * MINUTE, HOUR);
      mailerResult = { ok: true };
      sent.length = 0;
      await resend('ana@example.com');
      await verification.drain();

      expect(sent).toHaveLength(1);
      expect((await verify(neverDelivered)).status).toBe(400);
      expect((await verify(tokenOf(sent[0]))).status).toBe(200);
      expect((await login()).status).toBe(200);
    });

    it('un fallo del proveedor en el reenvío no se nota en la respuesta (202) y queda registrado', async () => {
      const pending = await register();
      await ageTokens(pending.userId, 2 * MINUTE, HOUR);
      mailerResult = { ok: false, reason: 'provider_error', errorCode: 'rate_limit_exceeded' };
      logLines.length = 0;

      const response = await resend('ana@example.com');
      await verification.drain();

      expect(response.status).toBe(202);
      expect(logLines.map((line) => JSON.parse(line).event)).toContain('verification_email_failed');
    });

    it('con la base de datos caída sigue respondiendo 202 (no filtra el fallo) y lo registra sin datos', async () => {
      const brokenPool = await openTestPool();
      const brokenVerification = createPostgresVerificationService(brokenPool, {
        mailer,
        appOrigin: TEST_APP_ORIGIN,
        logger,
      });
      const brokenApp = createApp(
        testAppDeps({
          checkDatabase: async () => true,
          verificationService: brokenVerification,
          securityLogger: logger,
        }),
      );
      await brokenPool.end();
      logLines.length = 0;

      const response = await resend('ana@example.com', brokenApp);
      await brokenVerification.drain();

      expect(response.status).toBe(202);
      expect(logLines.map((line) => JSON.parse(line).event)).toContain(
        'verification_resend_failed',
      );
      expect(logLines.join('\n')).not.toContain('ana@example.com');
    });

    it.each([
      ['correo inválido', { email: 'no-es-un-correo' }],
      ['sin correo', {}],
      ['campo desconocido', { email: 'ana@example.com', emailVerified: true }],
    ])('%s: 400 y no se envía nada', async (_name, body) => {
      await register();
      sent.length = 0;

      const response = await json(app, '/api/auth/verification/resend', body);

      expect(response.status).toBe(400);
      await verification.drain();
      expect(sent).toHaveLength(0);
    });

    it('sin Origin o de otro origen: 403 y no se envía nada', async () => {
      const pending = await register();
      await ageTokens(pending.userId, 2 * MINUTE, HOUR);
      sent.length = 0;

      const noOrigin = await request(app)
        .post('/api/auth/verification/resend')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ email: 'ana@example.com' }));
      const evil = await request(app)
        .post('/api/auth/verification/resend')
        .set('Origin', 'https://evil.example')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ email: 'ana@example.com' }));
      await verification.drain();

      expect([noOrigin.status, evil.status]).toEqual([403, 403]);
      expect(sent).toHaveLength(0);
    });

    it('límite por correo + IP: la 3.ª solicitud es 429 aunque las anteriores fueran 202, y el reenvío no se multiplica', async () => {
      const limited = buildApp({
        rateLimits: { ...unlimitedRateLimits, resendPerEmailIp: { windowMs: 3_600_000, limit: 2 } },
      });
      const pending = await register();
      await ageTokens(pending.userId, 2 * MINUTE, HOUR);
      sent.length = 0;

      const statuses: number[] = [];
      for (let i = 0; i < 4; i += 1)
        statuses.push((await resend('ana@example.com', limited)).status);
      await verification.drain();

      expect(statuses).toEqual([202, 202, 429, 429]);
      expect(sent.length).toBeLessThanOrEqual(1);
    });

    it('límite por IP: tras el límite 429 con Retry-After, para cualquier correo', async () => {
      const limited = buildApp({
        rateLimits: { ...unlimitedRateLimits, resendPerIp: { windowMs: 3_600_000, limit: 2 } },
      });

      await resend('a@example.com', limited);
      await resend('b@example.com', limited);
      const blocked = await resend('c@example.com', limited);

      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('con TRUST_PROXY=false, cambiar X-Forwarded-For no esquiva el límite', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const limited = buildApp({
        trustProxy: false,
        rateLimits: { ...unlimitedRateLimits, resendPerIp: { windowMs: 3_600_000, limit: 2 } },
      });

      const statuses: number[] = [];
      for (let i = 0; i < 4; i += 1) {
        statuses.push(
          (await resend(`u${i}@example.com`, limited).set('X-Forwarded-For', `203.0.113.${i + 1}`))
            .status,
        );
      }

      expect(statuses).toEqual([202, 202, 429, 429]);
    });
  });

  describe('registros de seguridad y datos', () => {
    it('ningún flujo deja tokens, enlaces, correos, contraseñas ni hashes en los logs; la IP solo en los eventos autorizados', async () => {
      const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      const first = await register('ana@example.com');
      await login();
      await verify(generateVerificationToken());
      await ageTokens(first.userId, 2 * MINUTE, HOUR);
      await resend('ana@example.com');
      await verification.drain();
      const fresh = tokenOf(sent.at(-1));
      await verify(fresh);
      await verify(fresh);
      await login('ana@example.com', 'contraseña-incorrecta-secreta');
      await resend('nadie@example.com');
      await verification.drain();
      const storedHash = (
        await rows<{ password_hash: string }>('SELECT password_hash FROM users')
      )[0]?.password_hash;

      const entries = logLines.map((line) => JSON.parse(line));
      const events = entries.map((entry) => entry.event);
      for (const expected of [
        'verification_email_sent',
        'register_succeeded',
        'login_failed',
        'verification_token_rejected',
        'email_verified',
      ]) {
        expect(events).toContain(expected);
      }
      const withIp = new Set(entries.filter((entry) => 'ip' in entry).map((entry) => entry.event));
      for (const event of withIp) {
        expect(['login_failed', 'rate_limited', 'csrf_rejected']).toContain(event);
      }

      const everything = [
        ...logLines,
        ...consoleLog.mock.calls.flat().map(String),
        ...consoleWarn.mock.calls.flat().map(String),
        ...consoleError.mock.calls.flat().map(String),
      ].join('\n');
      for (const secret of [
        first.token,
        fresh,
        'ana@example.com',
        'nadie@example.com',
        PASSWORD,
        'contraseña-incorrecta-secreta',
        storedHash ?? 'sin-hash',
        // El ENLACE del correo (no la ruta de la API, que sí aparece legítimamente en el log).
        '/verify-email#',
        '#token=',
        'argon2id',
      ]) {
        expect(everything).not.toContain(secret);
      }
    });

    it('el correo enviado contiene el enlace con el token en el fragmento y no incluye rutas locales', async () => {
      await register();

      const [message] = sent;
      expect(message?.html).toContain(`href="${TEST_APP_ORIGIN}/verify-email#token=`);
      for (const body of [message?.html, message?.text]) {
        expect(body).not.toMatch(/[A-Za-z]:\\/);
        expect(body).not.toContain('file://');
      }
    });
  });
});
