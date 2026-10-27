import { registerResponseSchema } from '@dog-training/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { verifyPassword } from '../auth/passwordHasher.js';
import { createPostgresAuthService } from '../auth/postgresAuthService.js';
import { createPostgresVerificationService } from '../auth/postgresVerificationService.js';
import { hashVerificationToken } from '../auth/verificationTokens.js';
import type { EmailMessage, Mailer, SendEmailResult } from '../email/mailer.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { getSetCookies } from '../testing/setCookie.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { TEST_APP_ORIGIN, testAppDeps, testHttpConfig } from '../testing/testApp.js';

const REGISTER = '/api/auth/register';
const PASSWORD = 'una-clave-larga-123';

// Argon2id real (64 MiB, 3 pasadas): ~80 ms por registro, así que se hacen pocos. El proveedor de
// correo es SIEMPRE simulado.
describe('POST /api/auth/register con PostgreSQL de pruebas', () => {
  let pool: pg.Pool;
  let authService: AuthService;
  let app: ReturnType<typeof createApp>;
  let mailerResult: SendEmailResult;
  const sent: EmailMessage[] = [];
  const logLines: string[] = [];

  const logger = createSecurityLogger({
    info: (line) => logLines.push(line),
    warn: (line) => logLines.push(line),
  });
  const mailer: Mailer = {
    async send(message) {
      sent.push(message);
      return mailerResult;
    },
  };

  const buildApp = (target: pg.Pool, service: AuthService) =>
    createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService: service,
        verificationService: createPostgresVerificationService(target, {
          mailer,
          appOrigin: testHttpConfig.appOrigin,
          logger,
        }),
        httpConfig: testHttpConfig,
        securityLogger: logger,
      }),
    );

  const register = (body: unknown, origin: string | null = TEST_APP_ORIGIN) => {
    const req = request(app).post(REGISTER).set('Content-Type', 'application/json');
    return (origin === null ? req : req.set('Origin', origin)).send(JSON.stringify(body));
  };

  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;
  const count = async (
    table: 'users' | 'sessions' | 'email_verification_tokens',
  ): Promise<number> =>
    (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0]?.n ?? 0;

  const tokenOf = (message: EmailMessage | undefined): string => {
    const match = /#token=([A-Za-z0-9_-]{43})/.exec(message?.text ?? '');
    if (!match?.[1]) throw new Error('el correo no contiene un enlace de verificación');
    return match[1];
  };

  beforeAll(async () => {
    pool = await openTestPool();
    authService = await createPostgresAuthService(pool);
    app = buildApp(pool, authService);
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
    sent.length = 0;
    logLines.length = 0;
    mailerResult = { ok: true };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  it('registra la cuenta SIN verificar: 201 con emailSent, sin cookie ni sesión', async () => {
    const response = await register({ email: 'Ana@Example.com', password: PASSWORD });

    expect(response.status).toBe(201);
    const body = registerResponseSchema.parse(response.body);
    expect(body).toEqual({ user: { id: body.user.id, email: 'ana@example.com' }, emailSent: true });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(response.body).not.toHaveProperty('csrfToken');
    expect(await count('sessions')).toBe(0);

    const stored = await rows<{
      email: string;
      password_hash: string;
      email_verified_at: Date | null;
    }>('SELECT email, password_hash, email_verified_at FROM users');
    expect(stored).toHaveLength(1);
    expect(stored[0]?.email_verified_at).toBeNull();
    expect(stored[0]?.password_hash.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
    expect(stored[0]?.password_hash).not.toContain(PASSWORD);
    expect(await verifyPassword(stored[0]?.password_hash ?? '', PASSWORD)).toBe(true);
  });

  it('envía un único correo de verificación al registrado, con el enlace de la web y caducidad de 24 horas', async () => {
    await register({ email: 'ana@example.com', password: PASSWORD });

    expect(sent).toHaveLength(1);
    const [message] = sent;
    expect(message?.to).toBe('ana@example.com');
    expect(message?.subject).toBe('Verifica tu correo electrónico en Evolución Canina');
    expect(message?.html).toContain(`${TEST_APP_ORIGIN}/verify-email#token=${tokenOf(message)}`);
    expect(message?.html).toContain('caduca en 24 horas');
    expect(message?.text).toContain('solo puede utilizarse una vez');
  });

  it('el token del correo coincide con el hash guardado, y NI el token NI el enlace salen en la respuesta', async () => {
    const response = await register({ email: 'ana@example.com', password: PASSWORD });
    const token = tokenOf(sent[0]);

    const stored = await rows<{ token_hash: Buffer; user_id: string; consumed_at: Date | null }>(
      'SELECT token_hash, user_id, consumed_at FROM email_verification_tokens',
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.token_hash.equals(hashVerificationToken(token))).toBe(true);
    expect(stored[0]?.user_id).toBe(response.body.user.id);
    expect(stored[0]?.consumed_at).toBeNull();

    const everything = JSON.stringify({ body: response.body, headers: response.headers });
    expect(everything).not.toContain(token);
    expect(everything).not.toMatch(/verify-email|verificationToken/);
    const dump = JSON.stringify([
      ...(await rows('SELECT * FROM users')),
      ...(await rows('SELECT * FROM email_verification_tokens')),
    ]);
    expect(dump).not.toContain(token);
  });

  it('si el proveedor falla, la cuenta se crea igualmente: 201 con emailSent=false y se puede reenviar', async () => {
    mailerResult = { ok: false, reason: 'provider_error', errorCode: 'application_error' };

    const response = await register({ email: 'ana@example.com', password: PASSWORD });

    expect(response.status).toBe(201);
    expect(response.body.emailSent).toBe(false);
    expect(await count('users')).toBe(1);
    expect(await count('email_verification_tokens')).toBe(1);
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(logLines.map((line) => JSON.parse(line).event)).toContain('verification_email_failed');
  });

  it('con el proveedor sin configurar el registro funciona: emailSent=false', async () => {
    mailerResult = { ok: false, reason: 'not_configured' };
    const response = await register({ email: 'ana@example.com', password: PASSWORD });
    expect(response.status).toBe(201);
    expect(response.body.emailSent).toBe(false);
  });

  it('un correo repetido (también con otras mayúsculas): 409 sin cookie, sin correo y sin crear nada más', async () => {
    await register({ email: 'ana@example.com', password: PASSWORD });
    sent.length = 0;

    const same = await register({ email: 'ana@example.com', password: 'otra-clave-larga-9' });
    const otherCase = await register({ email: 'ANA@example.com', password: 'otra-clave-larga-9' });

    for (const response of [same, otherCase]) {
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('EMAIL_TAKEN');
      expect(getSetCookies(response.headers)).toEqual([]);
    }
    expect(sent).toHaveLength(0);
    expect(await count('users')).toBe(1);
    expect(await count('email_verification_tokens')).toBe(1);
  });

  it('con peticiones simultáneas del mismo correo, solo una crea la cuenta y se envía un único correo', async () => {
    const responses = await Promise.all(
      Array.from({ length: 3 }, () =>
        register({ email: 'carrera@example.com', password: PASSWORD }),
      ),
    );

    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 409)).toHaveLength(2);
    expect(sent).toHaveLength(1);
    expect(await count('users')).toBe(1);
    expect(await count('email_verification_tokens')).toBe(1);
  });

  it('una contraseña común: 400 PASSWORD_TOO_COMMON, sin correo y sin crear nada', async () => {
    const response = await register({ email: 'ana@example.com', password: 'Password1234' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('PASSWORD_TOO_COMMON');
    expect(sent).toHaveLength(0);
    expect(await count('users')).toBe(0);
    expect(await count('email_verification_tokens')).toBe(0);
  });

  it('las peticiones rechazadas por las protecciones HTTP no crean usuarios, tokens ni correos', async () => {
    const valid = { email: 'ana@example.com', password: PASSWORD };

    const noOrigin = await register(valid, null);
    const wrongOrigin = await register(valid, 'https://evil.example');
    const nullOrigin = await register(valid, 'null');
    const wrongType = await request(app)
      .post(REGISTER)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify(valid));
    const invalidBody = await register({ email: 'mal', password: 'corta' });
    const extraField = await register({ ...valid, emailVerified: true });

    expect([noOrigin, wrongOrigin, nullOrigin].map((r) => r.status)).toEqual([403, 403, 403]);
    expect(wrongType.status).toBe(415);
    expect([invalidBody, extraField].map((r) => r.status)).toEqual([400, 400]);
    expect(await count('users')).toBe(0);
    expect(await count('email_verification_tokens')).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('no se puede registrar una cuenta ya verificada: el cuerpo no admite emailVerified', async () => {
    const response = await register({
      email: 'ana@example.com',
      password: PASSWORD,
      emailVerified: true,
    });
    expect(response.status).toBe(400);
    expect(await count('users')).toBe(0);
  });

  it('una cookie previa del cliente no se toca ni se emite una nueva', async () => {
    const response = await register({ email: 'ana@example.com', password: PASSWORD }).set(
      'Cookie',
      `dogapp_sid=${'A'.repeat(43)}`,
    );

    expect(response.status).toBe(201);
    expect(getSetCookies(response.headers)).toEqual([]);
  });

  it('un fallo de la base de datos: 500 genérico, sin cookie, sin correo y sin detalles', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const brokenPool = await openTestPool();
    const brokenApp = buildApp(brokenPool, await createPostgresAuthService(brokenPool));
    await brokenPool.end();

    const response = await request(brokenApp)
      .post(REGISTER)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'ana@example.com', password: PASSWORD }));

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(sent).toHaveLength(0);
    expect(consoleError).toHaveBeenCalled();
    expect(consoleError.mock.calls.flat().map(String).join('\n')).not.toContain(PASSWORD);
    expect(await count('users')).toBe(0);
  });

  it('los registros de seguridad no contienen contraseñas, hashes, tokens, enlaces ni correos', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    await register({ email: 'ana@example.com', password: PASSWORD });
    const token = tokenOf(sent[0]);
    await register({ email: 'ana@example.com', password: PASSWORD });
    await register({ email: 'luis@example.com', password: 'Password1234' });
    await register({ email: 'mal', password: 'corta-secreta' });
    await register({ email: 'ana@example.com', password: PASSWORD }, 'https://evil.example');
    const storedHash = (await rows<{ password_hash: string }>('SELECT password_hash FROM users'))[0]
      ?.password_hash;

    expect(logLines.map((line) => JSON.parse(line).event)).toEqual([
      'verification_email_sent',
      'register_succeeded',
      'register_email_taken',
      'register_password_too_common',
      'validation_failed',
      'origin_rejected',
    ]);
    const everything = [
      ...logLines,
      ...consoleLog.mock.calls.flat().map(String),
      ...consoleWarn.mock.calls.flat().map(String),
      ...consoleError.mock.calls.flat().map(String),
    ].join('\n');
    for (const secret of [
      PASSWORD,
      'Password1234',
      'corta-secreta',
      token,
      storedHash ?? 'sin-hash',
      'ana@example.com',
      'luis@example.com',
      'verify-email',
      'argon2id',
      'dogapp_sid',
    ]) {
      expect(everything).not.toContain(secret);
    }
  });
});
