import { createHash } from 'node:crypto';
import { registerResponseSchema } from '@dog-training/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { createPostgresAuthService } from '../auth/postgresAuthService.js';
import { hashSessionId } from '../auth/sessionTokens.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { getSetCookies } from '../testing/setCookie.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { TEST_APP_ORIGIN, testAppDeps, testHttpConfig } from '../testing/testApp.js';

const REGISTER = '/api/auth/register';
const PASSWORD = 'una-clave-larga-123';

// Argon2id real (64 MiB, 3 pasadas): ~80 ms por registro, así que se hacen pocos.
describe('POST /api/auth/register con PostgreSQL de pruebas', () => {
  let pool: pg.Pool;
  let service: AuthService;
  let app: ReturnType<typeof createApp>;
  const logLines: string[] = [];

  const register = (body: unknown, origin: string | null = TEST_APP_ORIGIN) => {
    const req = request(app).post(REGISTER).set('Content-Type', 'application/json');
    return (origin === null ? req : req.set('Origin', origin)).send(JSON.stringify(body));
  };

  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;

  const count = async (table: 'users' | 'sessions'): Promise<number> =>
    (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0]?.n ?? 0;

  const cookieOf = (response: { headers: Record<string, unknown> }) => {
    const cookie = getSetCookies(response.headers)[0];
    if (!cookie) throw new Error('la respuesta no trae cookie');
    return cookie;
  };

  beforeAll(async () => {
    pool = await openTestPool();
    service = await createPostgresAuthService(pool);
    app = createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService: service,
        httpConfig: testHttpConfig,
        securityLogger: createSecurityLogger({
          info: (line) => logLines.push(line),
          warn: (line) => logLines.push(line),
        }),
      }),
    );
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
    logLines.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  it('registra al usuario: 201, cookie de sesión y cuerpo sin identificadores sensibles', async () => {
    const response = await register({ email: 'Ana@Example.com', password: PASSWORD });

    expect(response.status).toBe(201);
    const body = registerResponseSchema.parse(response.body);
    expect(body.user.email).toBe('ana@example.com');
    expect(response.headers['cache-control']).toBe('no-store');

    const cookie = cookieOf(response);
    expect(cookie.name).toBe('dogapp_sid');
    expect(cookie.attributes).toMatchObject({ httponly: true, samesite: 'Lax', path: '/' });
    expect(cookie.attributes).not.toHaveProperty('secure');
    expect(cookie.attributes).not.toHaveProperty('domain');
    const maxAge = Number(cookie.attributes['max-age']);
    expect(maxAge).toBeLessThanOrEqual(30 * 24 * 3600);
    expect(maxAge).toBeGreaterThan(30 * 24 * 3600 - 120);

    // El identificador de sesión solo está en la cookie.
    const bodyText = JSON.stringify(response.body);
    expect(bodyText).not.toContain(cookie.value);
    expect(bodyText).not.toMatch(/hash|sessionId/i);
  });

  it('en la base de datos hay un hash Argon2id y solo el hash del identificador de sesión', async () => {
    const response = await register({ email: 'ana@example.com', password: PASSWORD });
    const sessionId = cookieOf(response).value;

    const users = await rows<{ id: string; email: string; password_hash: string }>(
      'SELECT id, email, password_hash FROM users',
    );
    expect(users).toHaveLength(1);
    expect(users[0]?.password_hash.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
    expect(users[0]?.password_hash).not.toContain(PASSWORD);
    expect(response.body.user.id).toBe(users[0]?.id);

    const sessions = await rows<{ id_hash: Buffer; user_id: string; csrf_token: string }>(
      'SELECT id_hash, user_id, csrf_token FROM sessions',
    );
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.user_id).toBe(users[0]?.id);
    expect(sessions[0]?.id_hash.equals(hashSessionId(sessionId))).toBe(true);
    expect(
      sessions[0]?.id_hash.equals(
        createHash('sha256').update(Buffer.from(sessionId, 'base64url')).digest(),
      ),
    ).toBe(true);
    expect(sessions[0]?.csrf_token).toBe(response.body.csrfToken);

    // El identificador en claro no aparece en ninguna columna de ninguna tabla.
    const dump = JSON.stringify([
      ...(await rows('SELECT * FROM users')),
      ...(await rows('SELECT * FROM sessions')),
    ]);
    expect(dump).not.toContain(sessionId);
    expect(dump).not.toContain(PASSWORD);
  });

  it('la sesión emitida se puede resolver con el servicio y pertenece al usuario creado', async () => {
    const response = await register({ email: 'ana@example.com', password: PASSWORD });

    const resolved = await service.resolveSession(cookieOf(response).value);

    expect(resolved?.user).toEqual({ id: response.body.user.id, email: 'ana@example.com' });
    expect(resolved?.csrfToken).toBe(response.body.csrfToken);
  });

  it('un correo repetido (también con otras mayúsculas): 409 sin cookie y sin crear nada más', async () => {
    await register({ email: 'ana@example.com', password: PASSWORD });

    const same = await register({ email: 'ana@example.com', password: 'otra-clave-larga-9' });
    const otherCase = await register({ email: 'ANA@example.com', password: 'otra-clave-larga-9' });

    for (const response of [same, otherCase]) {
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('EMAIL_TAKEN');
      expect(getSetCookies(response.headers)).toEqual([]);
    }
    expect(await count('users')).toBe(1);
    expect(await count('sessions')).toBe(1);
  });

  it('con peticiones simultáneas del mismo correo, solo una crea la cuenta y recibe cookie', async () => {
    const responses = await Promise.all(
      Array.from({ length: 3 }, () =>
        register({ email: 'carrera@example.com', password: PASSWORD }),
      ),
    );

    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 409)).toHaveLength(2);
    expect(responses.flatMap((response) => getSetCookies(response.headers))).toHaveLength(1);
    expect(await count('users')).toBe(1);
    expect(await count('sessions')).toBe(1);
  });

  it('una contraseña común: 400 PASSWORD_TOO_COMMON, sin cookie y sin crear nada', async () => {
    const response = await register({ email: 'ana@example.com', password: 'Password1234' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('PASSWORD_TOO_COMMON');
    expect(getSetCookies(response.headers)).toEqual([]);
    expect(await count('users')).toBe(0);
    expect(await count('sessions')).toBe(0);
  });

  it('las peticiones rechazadas por las protecciones HTTP no crean usuarios ni sesiones', async () => {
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
    const extraField = await register({ ...valid, isAdmin: true });

    expect([noOrigin, wrongOrigin, nullOrigin].map((r) => r.status)).toEqual([403, 403, 403]);
    expect(wrongType.status).toBe(415);
    expect([invalidBody, extraField].map((r) => r.status)).toEqual([400, 400]);
    for (const response of [
      noOrigin,
      wrongOrigin,
      nullOrigin,
      wrongType,
      invalidBody,
      extraField,
    ]) {
      expect(getSetCookies(response.headers)).toEqual([]);
    }
    expect(await count('users')).toBe(0);
    expect(await count('sessions')).toBe(0);
  });

  it('aislamiento: dos usuarios reciben cookies y tokens CSRF distintos y cada sesión resuelve al suyo', async () => {
    const anaResponse = await register({ email: 'ana@example.com', password: PASSWORD });
    const luisResponse = await register({
      email: 'luis@example.com',
      password: 'otra-clave-larga-9',
    });

    const anaCookie = cookieOf(anaResponse).value;
    const luisCookie = cookieOf(luisResponse).value;
    expect(anaCookie).not.toBe(luisCookie);
    expect(anaResponse.body.csrfToken).not.toBe(luisResponse.body.csrfToken);
    expect(anaResponse.body.user.id).not.toBe(luisResponse.body.user.id);

    expect((await service.resolveSession(anaCookie))?.user.email).toBe('ana@example.com');
    expect((await service.resolveSession(luisCookie))?.user.email).toBe('luis@example.com');
    expect((await service.resolveSession(anaCookie))?.csrfToken).toBe(anaResponse.body.csrfToken);
    expect(await count('sessions')).toBe(2);
  });

  it('una cookie previa del cliente no se reutiliza: se emite un identificador nuevo y la anterior se revoca', async () => {
    const first = await register({ email: 'ana@example.com', password: PASSWORD });
    const oldCookie = cookieOf(first).value;

    const second = await register({
      email: 'luis@example.com',
      password: 'otra-clave-larga-9',
    }).set('Cookie', `dogapp_sid=${oldCookie}`);

    expect(second.status).toBe(201);
    const newCookie = cookieOf(second).value;
    expect(newCookie).not.toBe(oldCookie);
    expect((await service.resolveSession(newCookie))?.user.email).toBe('luis@example.com');
    // La sesión anterior se revoca (decisión de la Etapa 4: tras un registro o login correcto se
    // revoca la sesión que traiga la petición) y no se fusiona con la nueva.
    expect(await service.resolveSession(oldCookie)).toBeNull();
    expect(await rows('SELECT 1 FROM sessions')).toHaveLength(1);
  });

  it('un fallo de la base de datos: 500 genérico, sin cookie y sin detalles', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const brokenPool = await openTestPool();
    const brokenApp = createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService: await createPostgresAuthService(brokenPool),
        securityLogger: createSecurityLogger({ info() {}, warn() {} }),
      }),
    );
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
    expect(consoleError).toHaveBeenCalled();
    const logged = consoleError.mock.calls.flat().map(String).join('\n');
    expect(logged).not.toContain(PASSWORD);
    expect(await count('users')).toBe(0);
  });

  it('los registros de seguridad no contienen contraseñas, hashes, cookies, tokens ni correos', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const ok = await register({ email: 'ana@example.com', password: PASSWORD });
    await register({ email: 'ana@example.com', password: PASSWORD });
    await register({ email: 'luis@example.com', password: 'Password1234' });
    await register({ email: 'mal', password: 'corta-secreta' });
    await register({ email: 'ana@example.com', password: PASSWORD }, 'https://evil.example');
    const storedHash = (await rows<{ password_hash: string }>('SELECT password_hash FROM users'))[0]
      ?.password_hash;

    expect(logLines.map((line) => JSON.parse(line).event)).toEqual([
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
      storedHash ?? 'sin-hash',
      cookieOf(ok).value,
      ok.body.csrfToken,
      'ana@example.com',
      'luis@example.com',
      'dogapp_sid',
      'argon2id',
    ]) {
      expect(everything).not.toContain(secret);
    }
  });
});
