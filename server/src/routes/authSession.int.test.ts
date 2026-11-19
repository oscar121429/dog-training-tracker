import { hash } from '@node-rs/argon2';
import { authSessionResponseSchema } from '@dog-training/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { verifyPassword } from '../auth/passwordHasher.js';
import { createPostgresAuthService } from '../auth/postgresAuthService.js';
import { createPostgresVerificationService } from '../auth/postgresVerificationService.js';
import { SESSION_ABSOLUTE_LIFETIME_SECONDS } from '../auth/sessionPolicy.js';
import { startSessionPurge } from '../auth/sessionPurge.js';
import { createSessionRepository } from '../auth/sessionRepository.js';
import { generateCsrfToken, generateSessionId, hashSessionId } from '../auth/sessionTokens.js';
import { createUserRepository } from '../auth/userRepository.js';
import { buildHttpConfig } from '../config/http.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import type { RateLimitSettings } from '../middleware/rateLimit.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { getSetCookies } from '../testing/setCookie.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import {
  TEST_APP_ORIGIN,
  testAppDeps,
  testEmailLogId,
  unlimitedRateLimits,
} from '../testing/testApp.js';

const PASSWORD = 'una-clave-larga-123';
const OTHER_PASSWORD = 'otra-clave-larga-456';
const COOKIE = 'dogapp_sid';
const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

// Argon2id real (64 MiB, 3 pasadas): ~80 ms por registro o login, así que se hacen los justos.
describe('autenticación HTTP completa con PostgreSQL de pruebas', () => {
  let pool: pg.Pool;
  let service: AuthService;
  let app: ReturnType<typeof createApp>;
  const logLines: string[] = [];

  const logger = createSecurityLogger({
    info: (line) => logLines.push(line),
    warn: (line) => logLines.push(line),
  });

  const buildApp = (
    options: {
      authService?: AuthService;
      rateLimits?: RateLimitSettings;
      trustProxy?: false | number;
    } = {},
  ) =>
    createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService: options.authService ?? service,
        // Verificación real con un proveedor de correo SIMULADO (nunca se envía nada de verdad).
        verificationService: createPostgresVerificationService(pool, {
          mailer: { send: async () => ({ ok: true }) },
          appOrigin: TEST_APP_ORIGIN,
          logger,
        }),
        httpConfig: buildHttpConfig({
          APP_ORIGIN: TEST_APP_ORIGIN,
          TRUST_PROXY: options.trustProxy ?? false,
          REGISTRATION_OPEN: true,
        }),
        securityLogger: logger,
        rateLimits: options.rateLimits ?? unlimitedRateLimits,
      }),
    );

  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;
  const count = async (table: 'users' | 'sessions'): Promise<number> =>
    (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0]?.n ?? 0;

  const cookieOf = (response: { headers: Record<string, unknown> }): string => {
    const cookie = getSetCookies(response.headers)[0];
    if (!cookie) throw new Error('la respuesta no trae cookie');
    return cookie.value;
  };

  const json = (target: ReturnType<typeof createApp>, path: string, body: unknown) =>
    request(target)
      .post(path)
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));

  // Crea una cuenta utilizable: registro HTTP, correo marcado como verificado directamente en la base
  // de datos (la verificación real se prueba en verification.int.test.ts) e inicio de sesión.
  const signUp = async (email: string, password = PASSWORD) => {
    const registered = await json(app, '/api/auth/register', { email, password });
    expect(registered.status).toBe(201);
    const id = registered.body.user.id as string;
    await pool.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [id]);
    const login = await logIn(email, password);
    expect(login.status).toBe(200);
    return { id, cookie: cookieOf(login), csrf: login.body.csrfToken as string };
  };

  const logIn = (email: string, password = PASSWORD, target = app) =>
    json(target, '/api/auth/login', { email, password });
  const getSession = (cookie: string, target = app) =>
    request(target).get('/api/auth/session').set('Cookie', `${COOKIE}=${cookie}`);
  const logOut = (cookie: string, csrf: string | null, target = app) => {
    const req = request(target)
      .post('/api/auth/logout')
      .set('Origin', TEST_APP_ORIGIN)
      .set('Cookie', `${COOKIE}=${cookie}`);
    return csrf === null ? req : req.set('X-CSRF-Token', csrf);
  };

  const setTimes = async (
    cookie: string,
    times: { createdAgo?: number; lastActivityAgo?: number; expiresIn?: number },
  ) => {
    const createdAgo = times.createdAgo ?? 0;
    const expiresIn = times.expiresIn ?? SESSION_ABSOLUTE_LIFETIME_SECONDS - createdAgo;
    await pool.query(
      `UPDATE sessions
       SET created_at = now() - make_interval(secs => $2),
           last_activity_at = now() - make_interval(secs => $3),
           expires_at = now() + make_interval(secs => $4)
       WHERE id_hash = $1`,
      [hashSessionId(cookie), createdAgo, times.lastActivityAgo ?? 0, expiresIn],
    );
  };
  const sessionRow = async (cookie: string) =>
    (
      await rows<{ created_at: Date; last_activity_at: Date; expires_at: Date }>(
        'SELECT created_at, last_activity_at, expires_at FROM sessions WHERE id_hash = $1',
        [hashSessionId(cookie)],
      )
    )[0];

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
    service = await createPostgresAuthService(pool);
    app = buildApp();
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

  describe('login', () => {
    it('con credenciales correctas: 200, cookie de sesión nueva que se puede usar y esquema compartido', async () => {
      const user = await signUp('ana@example.com');

      const response = await logIn('ana@example.com');

      expect(response.status).toBe(200);
      const body = authSessionResponseSchema.parse(response.body);
      expect(body.user).toEqual({ id: user.id, email: 'ana@example.com' });
      const cookie = getSetCookies(response.headers)[0];
      expect(cookie?.name).toBe(COOKIE);
      expect(cookie?.attributes).toMatchObject({ httponly: true, samesite: 'Lax', path: '/' });
      expect(cookie?.attributes).not.toHaveProperty('secure');
      expect(cookie?.attributes).not.toHaveProperty('domain');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(JSON.stringify(response.body)).not.toContain(cookieOf(response));

      const session = await getSession(cookieOf(response));
      expect(session.status).toBe(200);
      expect(session.body.csrfToken).toBe(body.csrfToken);
    });

    it('acepta el correo con otras mayúsculas (citext)', async () => {
      await signUp('ana@example.com');
      expect((await logIn('  ANA@EXAMPLE.COM ')).status).toBe(200);
    });

    it('cuenta inexistente y contraseña incorrecta: respuestas idénticas y sin sesión nueva', async () => {
      await signUp('ana@example.com');
      const before = await count('sessions');

      const unknown = await logIn('nadie@example.com', PASSWORD);
      const wrong = await logIn('ana@example.com', OTHER_PASSWORD);

      expect(unknown.status).toBe(401);
      expect(unknown.body).toEqual({
        error: { code: 'INVALID_CREDENTIALS', message: 'Correo o contraseña incorrectos' },
      });
      expect(comparable(unknown)).toEqual(comparable(wrong));
      expect(getSetCookies(unknown.headers)).toEqual([]);
      expect(getSetCookies(wrong.headers)).toEqual([]);
      expect(await count('sessions')).toBe(before);
    });

    it('cada login crea una sesión nueva y distinta (rotación de identificadores)', async () => {
      const first = await signUp('ana@example.com');
      const second = await logIn('ana@example.com');
      const third = await logIn('ana@example.com');

      const ids = [first.cookie, cookieOf(second), cookieOf(third)];
      expect(new Set(ids).size).toBe(3);
      expect(new Set([first.csrf, second.body.csrfToken, third.body.csrfToken]).size).toBe(3);
      // Sin cookie previa en la petición, no se revoca ninguna: las tres siguen activas.
      for (const id of ids) expect((await getSession(id)).status).toBe(200);
      expect(await count('sessions')).toBe(3);
    });

    it('un hash antiguo (19 MiB, 2 pasadas) sigue sirviendo y se actualiza al hash actual', async () => {
      const legacy = await hash(PASSWORD, {
        algorithm: 2,
        version: 1,
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1,
        outputLen: 32,
      });
      const created = await createUserRepository(pool).create({
        email: 'ana@example.com',
        passwordHash: legacy,
      });
      await pool.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [created?.id]);

      const wrong = await logIn('ana@example.com', OTHER_PASSWORD);
      expect(wrong.status).toBe(401);
      expect(
        (await rows<{ password_hash: string }>('SELECT password_hash FROM users'))[0]
          ?.password_hash,
      ).toBe(legacy);

      const ok = await logIn('ana@example.com');
      expect(ok.status).toBe(200);
      const upgraded = (await rows<{ password_hash: string }>('SELECT password_hash FROM users'))[0]
        ?.password_hash;
      expect(upgraded).not.toBe(legacy);
      expect(upgraded?.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
      expect(await verifyPassword(upgraded ?? '', PASSWORD)).toBe(true);
    });

    it('revoca la sesión previa del navegador tras un login correcto (y solo entonces)', async () => {
      const user = await signUp('ana@example.com');
      const luis = await signUp('luis@example.com', OTHER_PASSWORD);

      // Un login FALLIDO con la cookie de Ana no la revoca.
      const failed = await logIn('ana@example.com', OTHER_PASSWORD).set(
        'Cookie',
        `${COOKIE}=${user.cookie}`,
      );
      expect(failed.status).toBe(401);
      expect((await getSession(user.cookie)).status).toBe(200);

      // Un login correcto con esa cookie la revoca y entrega una nueva.
      const ok = await logIn('ana@example.com').set('Cookie', `${COOKIE}=${user.cookie}`);
      expect(ok.status).toBe(200);
      const newCookie = cookieOf(ok);
      expect(newCookie).not.toBe(user.cookie);
      expect((await getSession(newCookie)).status).toBe(200);
      const revoked = await getSession(user.cookie);
      expect(revoked.status).toBe(401);
      expect(getSetCookies(revoked.headers)[0]).toMatchObject({ name: COOKIE, value: '' });

      // La sesión de otro usuario no se toca.
      expect((await getSession(luis.cookie)).status).toBe(200);
      expect(await count('sessions')).toBe(2);
    });

    it('si Ana inicia sesión como Luis con la cookie de Ana, la de Ana se revoca y las demás siguen', async () => {
      const ana = await signUp('ana@example.com');
      const luis = await signUp('luis@example.com', OTHER_PASSWORD);

      const ok = await logIn('luis@example.com', OTHER_PASSWORD).set(
        'Cookie',
        `${COOKIE}=${ana.cookie}`,
      );

      expect(ok.status).toBe(200);
      expect((await getSession(ana.cookie)).status).toBe(401);
      expect((await getSession(luis.cookie)).status).toBe(200);
      expect((await getSession(cookieOf(ok))).body.user.email).toBe('luis@example.com');
    });

    it('el registro NO crea sesión, no emite cookie y no toca la sesión que traiga la petición', async () => {
      const ana = await signUp('ana@example.com');

      const response = await json(app, '/api/auth/register', {
        email: 'luis@example.com',
        password: OTHER_PASSWORD,
      }).set('Cookie', `${COOKIE}=${ana.cookie}`);

      expect(response.status).toBe(201);
      expect(getSetCookies(response.headers)).toEqual([]);
      expect((await getSession(ana.cookie)).status).toBe(200);
      expect(await count('sessions')).toBe(1);
    });
  });

  describe('GET /api/auth/session: cookies y caducidad', () => {
    it('sin cookie: 401 UNAUTHENTICATED', async () => {
      const response = await request(app).get('/api/auth/session');
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
      expect(getSetCookies(response.headers)).toEqual([]);
    });

    it('cookie desconocida, malformada, duplicada o con el nombre del otro entorno: 401', async () => {
      const ana = await signUp('ana@example.com');

      const unknown = await getSession(generateSessionId());
      const malformed = await getSession('basura');
      const duplicated = await request(app)
        .get('/api/auth/session')
        .set('Cookie', `${COOKIE}=${ana.cookie}; ${COOKIE}=${ana.cookie}`);
      const otherEnvironment = await request(app)
        .get('/api/auth/session')
        .set('Cookie', `__Host-dogapp_sid=${ana.cookie}`);

      for (const response of [unknown, malformed, duplicated, otherEnvironment]) {
        expect(response.status).toBe(401);
      }
      // Las inválidas ordenan borrar la cookie; la del otro entorno simplemente se ignora.
      for (const response of [unknown, malformed, duplicated]) {
        expect(getSetCookies(response.headers)[0]).toMatchObject({ name: COOKIE, value: '' });
      }
      expect(getSetCookies(otherEnvironment.headers)).toEqual([]);
      // La sesión de Ana sigue intacta.
      expect((await getSession(ana.cookie)).status).toBe(200);
    });

    it('sesión con la caducidad absoluta superada: 401 y no se reactiva', async () => {
      const ana = await signUp('ana@example.com');
      await setTimes(ana.cookie, {
        createdAgo: SESSION_ABSOLUTE_LIFETIME_SECONDS + DAY,
        lastActivityAgo: 1,
        expiresIn: -60,
      });
      const before = await sessionRow(ana.cookie);

      for (let i = 0; i < 2; i += 1) {
        const response = await getSession(ana.cookie);
        expect(response.status).toBe(401);
        expect(getSetCookies(response.headers)[0]).toMatchObject({ name: COOKIE, value: '' });
      }
      expect(await sessionRow(ana.cookie)).toEqual(before);
    });

    it('sesión con 7 días de inactividad: 401 y no se reactiva; unos segundos antes sigue válida', async () => {
      const ana = await signUp('ana@example.com');

      await setTimes(ana.cookie, { createdAgo: 8 * DAY, lastActivityAgo: 7 * DAY - 60 });
      expect((await getSession(ana.cookie)).status).toBe(200);

      await setTimes(ana.cookie, { createdAgo: 9 * DAY, lastActivityAgo: 7 * DAY });
      const before = await sessionRow(ana.cookie);
      expect((await getSession(ana.cookie)).status).toBe(401);
      expect(await sessionRow(ana.cookie)).toEqual(before);
    });

    it('actualiza la actividad como máximo cada 5 minutos y nunca amplía la caducidad absoluta', async () => {
      const ana = await signUp('ana@example.com');

      await setTimes(ana.cookie, { createdAgo: DAY, lastActivityAgo: 2 * MINUTE });
      const recent = await sessionRow(ana.cookie);
      expect((await getSession(ana.cookie)).status).toBe(200);
      expect(await sessionRow(ana.cookie)).toEqual(recent);

      await setTimes(ana.cookie, { createdAgo: DAY, lastActivityAgo: 6 * MINUTE });
      const stale = await sessionRow(ana.cookie);
      expect((await getSession(ana.cookie)).status).toBe(200);
      const after = await sessionRow(ana.cookie);
      expect(after?.last_activity_at.getTime()).toBeGreaterThan(stale!.last_activity_at.getTime());
      expect(after?.expires_at).toEqual(stale?.expires_at);
      expect(after?.created_at).toEqual(stale?.created_at);
    });
  });

  describe('logout y CSRF', () => {
    it('con sesión, Origin y token CSRF: 204, cookie borrada y la sesión deja de servir', async () => {
      const ana = await signUp('ana@example.com');

      const response = await logOut(ana.cookie, ana.csrf);

      expect(response.status).toBe(204);
      expect(getSetCookies(response.headers)[0]).toMatchObject({ name: COOKIE, value: '' });
      expect(
        await rows('SELECT 1 FROM sessions WHERE id_hash = $1', [hashSessionId(ana.cookie)]),
      ).toEqual([]);
      expect((await getSession(ana.cookie)).status).toBe(401);
    });

    it('una sesión revocada no se puede reutilizar: ni para leerla ni para cerrar sesión de nuevo', async () => {
      const ana = await signUp('ana@example.com');
      await logOut(ana.cookie, ana.csrf);

      const again = await logOut(ana.cookie, ana.csrf);

      expect(again.status).toBe(401);
      expect(again.body.error.code).toBe('UNAUTHENTICATED');
      expect((await getSession(ana.cookie)).status).toBe(401);
    });

    it('sin token CSRF o con uno incorrecto: 403 y la sesión sigue viva (la cookie no se toca)', async () => {
      const ana = await signUp('ana@example.com');

      const missing = await logOut(ana.cookie, null);
      const wrong = await logOut(ana.cookie, generateCsrfToken());

      for (const response of [missing, wrong]) {
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe('CSRF_INVALID');
        expect(getSetCookies(response.headers)).toEqual([]);
      }
      expect((await getSession(ana.cookie)).status).toBe(200);
      expect(await count('sessions')).toBe(1);
    });

    it('sin Origin o con otro origen: 403 antes de autenticar, y la sesión sigue viva', async () => {
      const ana = await signUp('ana@example.com');

      const noOrigin = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', `${COOKIE}=${ana.cookie}`)
        .set('X-CSRF-Token', ana.csrf);
      const evil = await request(app)
        .post('/api/auth/logout')
        .set('Origin', 'https://evil.example')
        .set('Cookie', `${COOKIE}=${ana.cookie}`)
        .set('X-CSRF-Token', ana.csrf);

      expect(noOrigin.status).toBe(403);
      expect(noOrigin.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
      expect(evil.status).toBe(403);
      expect((await getSession(ana.cookie)).status).toBe(200);
    });

    it('CSRF cruzado: el token de otro usuario, o de otra sesión del mismo usuario, no sirve', async () => {
      const ana = await signUp('ana@example.com');
      const luis = await signUp('luis@example.com', OTHER_PASSWORD);
      const anaSecondSession = await logIn('ana@example.com');
      const anaSecondCookie = cookieOf(anaSecondSession);
      const anaSecondCsrf = anaSecondSession.body.csrfToken as string;

      expect((await logOut(ana.cookie, luis.csrf)).status).toBe(403);
      expect((await logOut(luis.cookie, ana.csrf)).status).toBe(403);
      expect((await logOut(ana.cookie, anaSecondCsrf)).status).toBe(403);
      expect((await logOut(anaSecondCookie, ana.csrf)).status).toBe(403);

      // Nada se revocó.
      expect(await count('sessions')).toBe(3);
      for (const cookie of [ana.cookie, luis.cookie, anaSecondCookie]) {
        expect((await getSession(cookie)).status).toBe(200);
      }
    });

    it('aislamiento: cerrar la sesión de un usuario no afecta a la de otro, y cada una resuelve a su dueño', async () => {
      const ana = await signUp('ana@example.com');
      const luis = await signUp('luis@example.com', OTHER_PASSWORD);

      expect((await getSession(ana.cookie)).body.user).toEqual({
        id: ana.id,
        email: 'ana@example.com',
      });
      expect((await getSession(luis.cookie)).body.user).toEqual({
        id: luis.id,
        email: 'luis@example.com',
      });

      expect((await logOut(ana.cookie, ana.csrf)).status).toBe(204);

      expect((await getSession(ana.cookie)).status).toBe(401);
      expect((await getSession(luis.cookie)).status).toBe(200);
      expect(await count('sessions')).toBe(1);
    });

    it('si la revocación falla en la base de datos: 500, la cookie se conserva y la sesión sigue en el servidor', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const failingLogout: AuthService = {
        ...service,
        logout: async () => {
          throw new Error('base de datos caída');
        },
      };
      const failingApp = buildApp({ authService: failingLogout });
      const ana = await signUp('ana@example.com');

      const response = await logOut(ana.cookie, ana.csrf, failingApp);

      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe('INTERNAL_ERROR');
      expect(getSetCookies(response.headers)).toEqual([]);
      expect((await getSession(ana.cookie)).status).toBe(200);
    });
  });

  describe('fallos de infraestructura', () => {
    it('con la base de datos caída, login, sesión y logout dan 500 genérico, sin crear ni borrar cookies', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const brokenPool = await openTestPool();
      const brokenApp = buildApp({ authService: await createPostgresAuthService(brokenPool) });
      await brokenPool.end();

      const login = await logIn('ana@example.com', PASSWORD, brokenApp);
      const session = await getSession(generateSessionId(), brokenApp);
      const logout = await logOut(generateSessionId(), generateCsrfToken(), brokenApp);

      for (const response of [login, session, logout]) {
        expect(response.status).toBe(500);
        expect(response.body).toEqual({
          error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
        });
        expect(getSetCookies(response.headers)).toEqual([]);
      }
      const logged = consoleError.mock.calls.flat().map(String).join('\n');
      expect(logged).not.toContain(PASSWORD);
    });
  });

  describe('límites de peticiones con la base de datos real', () => {
    const limits: RateLimitSettings = {
      ...unlimitedRateLimits,
      registerPerIp: { windowMs: 3_600_000, limit: 2 },
      loginPerIp: { windowMs: 3_600_000, limit: 100 },
      loginFailuresPerEmailIp: { windowMs: 3_600_000, limit: 2 },
    };

    it('registro: tras el límite, 429 sin crear usuarios ni sesiones', async () => {
      const limited = buildApp({ rateLimits: limits });

      const first = await json(limited, '/api/auth/register', {
        email: 'a@example.com',
        password: PASSWORD,
      });
      const second = await json(limited, '/api/auth/register', {
        email: 'b@example.com',
        password: PASSWORD,
      });
      const third = await json(limited, '/api/auth/register', {
        email: 'c@example.com',
        password: PASSWORD,
      });

      expect([first.status, second.status, third.status]).toEqual([201, 201, 429]);
      expect(third.body.error.code).toBe('RATE_LIMITED');
      expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
      expect(getSetCookies(third.headers)).toEqual([]);
      expect(await count('users')).toBe(2);
      expect(await count('sessions')).toBe(0);
    });

    it('login: tras 2 fallos de un correo desde una IP, ni la contraseña correcta entra; otra IP sí', async () => {
      await signUp('ana@example.com');
      const limited = buildApp({ rateLimits: limits, trustProxy: 1 });
      const from = (ip: string, password: string) =>
        logIn('ana@example.com', password, limited).set('X-Forwarded-For', ip);
      const sessionsBefore = await count('sessions');

      expect((await from('203.0.113.1', OTHER_PASSWORD)).status).toBe(401);
      expect((await from('203.0.113.1', OTHER_PASSWORD)).status).toBe(401);
      const blocked = await from('203.0.113.1', PASSWORD);
      expect(blocked.status).toBe(429);
      expect(getSetCookies(blocked.headers)).toEqual([]);
      expect(await count('sessions')).toBe(sessionsBefore);

      // Desde otra IP el mismo correo puede iniciar sesión: no hay bloqueo de cuenta.
      expect((await from('203.0.113.2', PASSWORD)).status).toBe(200);
    });

    it('login correcto repetido no consume el cupo de fallos', async () => {
      await signUp('ana@example.com');
      const limited = buildApp({ rateLimits: limits });
      for (let i = 0; i < 4; i += 1) {
        expect((await logIn('ana@example.com', PASSWORD, limited)).status).toBe(200);
      }
      expect((await logIn('ana@example.com', OTHER_PASSWORD, limited)).status).toBe(401);
    });
  });

  describe('revocación de la sesión previa cuando falla (base de datos real)', () => {
    const failingRevocation = (): AuthService => ({
      ...service,
      logout: async () => {
        throw Object.assign(new Error('fallo al revocar con ana@example.com'), { code: '57P01' });
      },
    });

    it('el login sigue siendo correcto: la sesión nueva funciona y solo se registra el evento seguro', async () => {
      const failingApp = buildApp({ authService: failingRevocation() });
      const ana = await signUp('ana@example.com');
      logLines.length = 0;

      const response = await logIn('ana@example.com', PASSWORD, failingApp).set(
        'Cookie',
        `${COOKIE}=${ana.cookie}`,
      );

      expect(response.status).toBe(200);
      const newCookie = cookieOf(response);
      expect(newCookie).not.toBe(ana.cookie);
      // La sesión nueva funciona con el servicio real...
      const current = await getSession(newCookie);
      expect(current.status).toBe(200);
      expect(current.body.csrfToken).toBe(response.body.csrfToken);
      // ...y la anterior, que no se pudo revocar, sigue existiendo (caducará por sí sola).
      expect(await count('sessions')).toBe(2);
      expect((await getSession(ana.cookie)).status).toBe(200);

      const events = logLines.map((line) => JSON.parse(line));
      expect(events.map((entry) => entry.event)).toEqual([
        'session_revocation_failed',
        'login_succeeded',
      ]);
      expect(events[0]).toMatchObject({ level: 'warn', errorCode: '57P01' });
      const text = logLines.join('\n');
      for (const secret of [
        'ana@example.com',
        ana.cookie,
        newCookie,
        PASSWORD,
        'fallo al revocar',
      ]) {
        expect(text).not.toContain(secret);
      }
    });
  });

  describe('rechazos previos al servicio con una sesión válida (base de datos real)', () => {
    it('validación, tipo de contenido, Origin y límite agotado no revocan ni crean sesiones', async () => {
      const ana = await signUp('ana@example.com');
      const cookie = `${COOKIE}=${ana.cookie}`;
      const limited = buildApp({
        rateLimits: {
          ...unlimitedRateLimits,
          registerPerIp: { windowMs: 3_600_000, limit: 1 },
          loginPerIp: { windowMs: 3_600_000, limit: 2 },
          loginFailuresPerEmailIp: { windowMs: 3_600_000, limit: 100 },
        },
      });

      const invalid = await json(app, '/api/auth/login', { email: 'mal', password: 'x' }).set(
        'Cookie',
        cookie,
      );
      const wrongType = await request(app)
        .post('/api/auth/login')
        .set('Origin', TEST_APP_ORIGIN)
        .set('Cookie', cookie)
        .set('Content-Type', 'text/plain')
        .send('x');
      const badOrigin = await json(app, '/api/auth/login', {
        email: 'ana@example.com',
        password: PASSWORD,
      })
        .set('Origin', 'https://evil.example')
        .set('Cookie', cookie);
      await json(limited, '/api/auth/login', { email: 'mal', password: 'x' });
      await json(limited, '/api/auth/login', { email: 'mal', password: 'x' });
      const rateLimited = await json(limited, '/api/auth/login', {
        email: 'ana@example.com',
        password: PASSWORD,
      }).set('Cookie', cookie);

      expect([invalid.status, wrongType.status, badOrigin.status, rateLimited.status]).toEqual([
        400, 415, 403, 429,
      ]);
      expect(await count('sessions')).toBe(1);
      expect((await getSession(ana.cookie)).status).toBe(200);
    });
  });

  describe('apagado ordenado de la limpieza periódica (base de datos real)', () => {
    it('stop() espera a una limpieza en curso: cerrar el pool después no provoca ningún error', async () => {
      const ownPool = await openTestPool();
      const lines: string[] = [];
      const ownLogger = createSecurityLogger({
        info: (line) => lines.push(line),
        warn: (line) => lines.push(line),
      });
      await ownPool.query('SELECT 1');
      let started = false;
      const job = startSessionPurge({
        purge: async () => {
          started = true;
          // Limpieza lenta: sigue en curso cuando se pide parar.
          await new Promise((resolve) => setTimeout(resolve, 250));
          return createSessionRepository(ownPool).purgeExpired();
        },
        logger: ownLogger,
        intervalMs: 3_600_000,
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(started).toBe(true);

      // Orden del apagado de server.ts: primero parar la limpieza, después cerrar el pool.
      await job.stop();
      await ownPool.end();

      expect(lines.map((line) => JSON.parse(line).event)).not.toContain('session_purge_failed');
    });

    it('sin esperar (pool cerrado con la limpieza en curso) la limpieza fallaría: por eso stop() va antes', async () => {
      const ownPool = await openTestPool();
      const lines: string[] = [];
      const ownLogger = createSecurityLogger({
        info: (line) => lines.push(line),
        warn: (line) => lines.push(line),
      });
      const job = startSessionPurge({
        purge: async () => {
          await new Promise((resolve) => setTimeout(resolve, 100));
          return createSessionRepository(ownPool).purgeExpired();
        },
        logger: ownLogger,
        intervalMs: 3_600_000,
      });
      await new Promise((resolve) => setTimeout(resolve, 10));

      await ownPool.end(); // orden incorrecto, a propósito
      await job.stop();

      const failed = lines
        .map((line) => JSON.parse(line))
        .find((e) => e.event === 'session_purge_failed');
      expect(failed).toBeDefined();
      // Y aun así, solo se registra un código, nunca el mensaje del error.
      expect(Object.keys(failed)).toEqual(
        expect.arrayContaining(['time', 'level', 'event', 'errorCode']),
      );
      expect(JSON.stringify(failed)).not.toMatch(/pool|after|end/i);
    });
  });

  describe('limpieza periódica de sesiones', () => {
    it('borra las caducadas (absoluta o inactividad), conserva las válidas y registra el recuento', async () => {
      const valid = await signUp('ana@example.com');
      const absolute = await logIn('ana@example.com');
      const idle = await logIn('ana@example.com');
      await setTimes(cookieOf(absolute), {
        createdAgo: SESSION_ABSOLUTE_LIFETIME_SECONDS + DAY,
        lastActivityAgo: 1,
        expiresIn: -60,
      });
      await setTimes(cookieOf(idle), { createdAgo: 9 * DAY, lastActivityAgo: 8 * DAY });

      const job = startSessionPurge({
        purge: () => createSessionRepository(pool).purgeExpired(),
        logger,
        intervalMs: 3_600_000,
      });
      await job.stop(); // espera a la primera ejecución, ya lanzada al arrancar

      expect(await count('sessions')).toBe(1);
      expect((await getSession(valid.cookie)).status).toBe(200);
      const purged = logLines
        .map((line) => JSON.parse(line))
        .find((e) => e.event === 'session_purged');
      expect(purged).toMatchObject({ level: 'info', count: 2 });
    });
  });

  describe('registro de seguridad', () => {
    it('ningún flujo deja secretos en los logs, y la IP solo aparece en los tres eventos autorizados', async () => {
      const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const limited = buildApp({
        rateLimits: {
          ...unlimitedRateLimits,
          registerPerIp: { windowMs: 3_600_000, limit: 100 },
          loginPerIp: { windowMs: 3_600_000, limit: 100 },
          loginFailuresPerEmailIp: { windowMs: 3_600_000, limit: 1 },
        },
      });

      const ana = await signUp('ana@example.com');
      const okLogin = await logIn('ana@example.com').set('Cookie', `${COOKIE}=${ana.cookie}`);
      await logIn('ana@example.com', 'contraseña-incorrecta-secreta', limited);
      await logIn('ana@example.com', 'contraseña-incorrecta-secreta', limited); // 429
      await logOut(cookieOf(okLogin), 'token-csrf-incorrecto-secreto');
      await logOut(cookieOf(okLogin), okLogin.body.csrfToken);
      await json(app, '/api/auth/login', { email: 'ana@example.com', password: PASSWORD }).set(
        'Origin',
        'https://evil.example',
      );

      const entries = logLines.map((line) => JSON.parse(line));
      expect(entries.map((entry) => entry.event)).toEqual([
        'verification_email_sent',
        'register_succeeded',
        'login_succeeded',
        'login_succeeded',
        'login_failed',
        'rate_limited',
        'csrf_rejected',
        'logout_succeeded',
        'origin_rejected',
      ]);
      const withIp = entries.filter((entry) => 'ip' in entry).map((entry) => entry.event);
      expect(withIp).toEqual(['login_failed', 'rate_limited', 'csrf_rejected']);
      expect(entries.find((entry) => entry.event === 'login_failed')?.emailId).toBe(
        testEmailLogId('ana@example.com'),
      );

      const everything = [
        ...logLines,
        ...consoleLog.mock.calls.flat().map(String),
        ...consoleWarn.mock.calls.flat().map(String),
        ...consoleError.mock.calls.flat().map(String),
      ].join('\n');
      const storedHash = (
        await rows<{ password_hash: string }>('SELECT password_hash FROM users')
      )[0]?.password_hash;
      for (const secret of [
        PASSWORD,
        'contraseña-incorrecta-secreta',
        'token-csrf-incorrecto-secreto',
        ana.cookie,
        cookieOf(okLogin),
        ana.csrf,
        okLogin.body.csrfToken,
        'ana@example.com',
        storedHash ?? 'sin-hash',
        'argon2id',
        'dogapp_sid',
      ]) {
        expect(everything).not.toContain(secret);
      }
    });
  });
});
