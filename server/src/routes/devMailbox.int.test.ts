import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { authSessionResponseSchema } from '@dog-training/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { createPostgresAuthService } from '../auth/postgresAuthService.js';
import { createPostgresVerificationService } from '../auth/postgresVerificationService.js';
import type { VerificationService } from '../auth/verificationService.js';
import { createDevMailboxMailer, LATEST_FILE } from '../email/devMailbox.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { getSetCookies } from '../testing/setCookie.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';

const PASSWORD = 'una-clave-larga-123';
const EMAIL = 'ana@example.com';
const COOKIE = 'dogapp_sid';

// Flujo completo con el buzón de desarrollo real (archivos en una carpeta temporal), el servicio de
// verificación real y PostgreSQL de pruebas. No se envía ningún correo ni se usan credenciales.
describe('buzón de desarrollo: registro → verificación → login → /app → logout', () => {
  let pool: pg.Pool;
  let auth: AuthService;
  let verification: VerificationService;
  let app: ReturnType<typeof createApp>;
  let dir: string;
  const logLines: string[] = [];

  const json = (path: string, body: unknown) =>
    request(app)
      .post(path)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));

  // Lee el último mensaje del buzón y extrae el token del enlace.
  const tokenFromMailbox = async (): Promise<string> => {
    const html = await readFile(path.join(dir, LATEST_FILE), 'utf8');
    const match = /\/verify-email#token=([A-Za-z0-9_-]{43})/.exec(html);
    if (!match?.[1]) throw new Error('el buzón no contiene un enlace de verificación');
    return match[1];
  };

  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;

  const register = async () => {
    const response = await json('/api/auth/register', { email: EMAIL, password: PASSWORD });
    expect(response.status).toBe(201);
    return { userId: response.body.user.id as string, response, token: await tokenFromMailbox() };
  };

  beforeAll(async () => {
    pool = await openTestPool();
    auth = await createPostgresAuthService(pool);
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
    dir = await mkdtemp(path.join(os.tmpdir(), 'dev-mailbox-int-'));
    logLines.length = 0;
    const logger = createSecurityLogger({
      info: (line) => logLines.push(line),
      warn: (line) => logLines.push(line),
    });
    verification = createPostgresVerificationService(pool, {
      mailer: createDevMailboxMailer({ dir }),
      appOrigin: TEST_APP_ORIGIN,
      logger,
    });
    app = createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService: auth,
        verificationService: verification,
        securityLogger: logger,
      }),
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await verification.drain();
    await rm(dir, { recursive: true, force: true });
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  it('flujo completo con acceso privado solo con sesión válida', async () => {
    // 1. Registro: cuenta sin verificar, sin sesión ni cookie, y mensaje en el buzón.
    const { response, token } = await register();
    expect(response.body.emailSent).toBe(true);
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(await rows('SELECT 1 FROM sessions')).toHaveLength(0);
    expect(
      (await rows<{ v: boolean }>('SELECT email_verified_at IS NULL AS v FROM users'))[0]?.v,
    ).toBe(true);
    // En la base solo hay el hash del token, nunca el token.
    const stored = await rows<{ token_hash: Buffer }>(
      'SELECT token_hash FROM email_verification_tokens',
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.token_hash.length).toBe(32);
    expect(stored[0]?.token_hash.toString('base64url')).not.toBe(token);

    // 2. Antes de verificar: el login se rechaza y /app (sesión) no está disponible.
    const early = await json('/api/auth/login', { email: EMAIL, password: PASSWORD });
    expect(early.status).toBe(403);
    expect(early.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    expect(getSetCookies(early.headers)).toEqual([]);
    expect((await request(app).get('/api/auth/session')).status).toBe(401);

    // 3. Verificación con el POST existente.
    const confirmed = await json('/api/auth/verify-email', { token });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toEqual({ verified: true });

    // 4. Reutilizar el mismo enlace falla.
    const reused = await json('/api/auth/verify-email', { token });
    expect(reused.status).toBe(400);
    expect(reused.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');

    // 5. Login correcto y sesión válida.
    const login = await json('/api/auth/login', { email: EMAIL, password: PASSWORD });
    expect(login.status).toBe(200);
    const session = authSessionResponseSchema.parse(login.body);
    const cookie = getSetCookies(login.headers)[0];
    expect(cookie?.name).toBe(COOKIE);
    const cookieHeader = `${COOKIE}=${cookie?.value}`;
    const current = await request(app).get('/api/auth/session').set('Cookie', cookieHeader);
    expect(current.status).toBe(200);
    expect(current.body.user.email).toBe(EMAIL);

    // 6. Logout (con CSRF) y bloqueo posterior con la misma cookie.
    const logout = await request(app)
      .post('/api/auth/logout')
      .set('Origin', TEST_APP_ORIGIN)
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', session.csrfToken);
    expect(logout.status).toBe(204);
    const after = await request(app).get('/api/auth/session').set('Cookie', cookieHeader);
    expect(after.status).toBe(401);
    expect(after.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rechaza un token inválido y uno caducado', async () => {
    const invalid = await json('/api/auth/verify-email', { token: 'x'.repeat(43) });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');

    const { userId, token } = await register();
    await pool.query(
      `UPDATE email_verification_tokens
       SET created_at = now() - interval '25 hours', expires_at = now() - interval '1 hour'
       WHERE user_id = $1`,
      [userId],
    );
    const expired = await json('/api/auth/verify-email', { token });
    expect(expired.status).toBe(400);
    expect(expired.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');
    expect(
      (await rows<{ v: boolean }>('SELECT email_verified_at IS NOT NULL AS v FROM users'))[0]?.v,
    ).toBe(false);
  });

  it('el reenvío deja un mensaje nuevo en el buzón que invalida el anterior', async () => {
    const { userId, token: first } = await register();
    // Salta el enfriamiento de 60 s sin esperar.
    await pool.query(
      "UPDATE email_verification_tokens SET created_at = now() - interval '5 minutes' WHERE user_id = $1",
      [userId],
    );
    const resent = await json('/api/auth/verification/resend', { email: EMAIL });
    expect(resent.status).toBe(202);
    await verification.drain();

    const second = await tokenFromMailbox();
    expect(second).not.toBe(first);
    expect((await json('/api/auth/verify-email', { token: first })).status).toBe(400);
    expect((await json('/api/auth/verify-email', { token: second })).status).toBe(200);
  });

  it('no deja tokens, enlaces ni cookies en los logs ni en la consola', async () => {
    const consoleSpies = (['log', 'info', 'warn', 'error'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    const { token } = await register();
    await json('/api/auth/login', { email: EMAIL, password: PASSWORD });
    await json('/api/auth/verify-email', { token });
    await json('/api/auth/verify-email', { token });
    const login = await json('/api/auth/login', { email: EMAIL, password: PASSWORD });
    const cookieValue = getSetCookies(login.headers)[0]?.value ?? '';
    expect(cookieValue).not.toBe('');

    const output = [
      ...logLines,
      ...consoleSpies.flatMap((spy) => spy.mock.calls.flat().map(String)),
    ].join('\n');
    expect(output).not.toContain(token);
    expect(output).not.toContain('verify-email#');
    expect(output).not.toContain('#token=');
    expect(output).not.toContain(cookieValue);
    expect(output).not.toContain(PASSWORD);
  });
});
