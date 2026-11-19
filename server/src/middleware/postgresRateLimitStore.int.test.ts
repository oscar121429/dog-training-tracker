import request from 'supertest';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService, LoginResult } from '../auth/authService.js';
import { generateCsrfToken, generateSessionId } from '../auth/sessionTokens.js';
import type { VerificationService } from '../auth/verificationService.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { TEST_APP_ORIGIN, testAppDeps, unlimitedRateLimits } from '../testing/testApp.js';
import {
  PostgresRateLimitStore,
  RateLimitStoreError,
  createPostgresRateLimitStoreFactory,
  purgeExpiredRateLimits,
} from './postgresRateLimitStore.js';

// Pruebas de integración contra PostgreSQL REAL, solo en la base de pruebas (dogapp_test, con sus guardas:
// openTestPool y resetTestDatabase). "Dos instancias" = dos almacenes (o dos aplicaciones) con POOLS
// DISTINTOS sobre la misma base, como dos funciones serverless simultáneas.

const HASH_KEY = 'i'.repeat(32);
const MINUTE = 60_000;

describe('PostgresRateLimitStore con PostgreSQL real', () => {
  let poolA: pg.Pool;
  let poolB: pg.Pool;

  const makeStore = (pool: pg.Pool, name = 'login_ip', windowMs = MINUTE) =>
    new PostgresRateLimitStore({ db: pool, hashKey: HASH_KEY, name, windowMs });

  const rows = async () =>
    (
      await poolA.query<{ key_hash: Buffer; hits: number; reset_at: Date }>(
        'SELECT key_hash, hits, reset_at FROM rate_limits ORDER BY reset_at',
      )
    ).rows;

  const expireAll = () =>
    poolA.query("UPDATE rate_limits SET reset_at = now() - interval '1 second'");

  beforeAll(async () => {
    poolA = await openTestPool();
    poolB = await openTestPool();
  });

  beforeEach(async () => {
    await resetTestDatabase(poolA);
  });

  afterAll(async () => {
    if (poolB) await poolB.end();
    await closeTestPool(poolA);
  });

  describe('contador', () => {
    it('increment cuenta 1, 2, 3 y devuelve el fin de ventana fijado por PostgreSQL', async () => {
      const store = makeStore(poolA, 'login_ip', 30 * MINUTE);
      const before = Date.now();

      const first = await store.increment('203.0.113.7');
      const second = await store.increment('203.0.113.7');
      const third = await store.increment('203.0.113.7');

      expect([first.totalHits, second.totalHits, third.totalHits]).toEqual([1, 2, 3]);
      // La ventana no se renueva con cada incremento: el fin es el del primero.
      expect(second.resetTime?.getTime()).toBe(first.resetTime?.getTime());
      const reset = first.resetTime?.getTime() ?? 0;
      expect(reset).toBeGreaterThan(before + 29 * MINUTE);
      expect(reset).toBeLessThan(Date.now() + 31 * MINUTE);
    });

    it('decrement resta uno y nunca baja de 0', async () => {
      const store = makeStore(poolA);
      await store.increment('k');
      await store.increment('k');
      await store.increment('k');

      await store.decrement('k');
      expect((await store.get('k'))?.totalHits).toBe(2);

      await store.decrement('k');
      await store.decrement('k');
      await store.decrement('k');
      await store.decrement('k');
      expect((await store.get('k'))?.totalHits).toBe(0);
      expect((await rows()).every((row) => row.hits >= 0)).toBe(true);
      // Tras llegar a 0 el siguiente incremento vuelve a contar desde 1.
      expect((await store.increment('k')).totalHits).toBe(1);
    });

    it('decrement sobre una clave inexistente no crea nada', async () => {
      await makeStore(poolA).decrement('desconocida');

      expect(await rows()).toHaveLength(0);
    });

    it('resetKey borra solo esa clave', async () => {
      const store = makeStore(poolA);
      await store.increment('a');
      await store.increment('a');
      await store.increment('b');

      await store.resetKey('a');

      expect(await store.get('a')).toBeUndefined();
      expect((await store.get('b'))?.totalHits).toBe(1);
      expect((await store.increment('a')).totalHits).toBe(1);
    });

    it('al expirar la ventana el contador vuelve a 1 con una ventana nueva (reloj de PostgreSQL)', async () => {
      const store = makeStore(poolA, 'login_ip', 10 * MINUTE);
      await store.increment('k');
      await store.increment('k');
      const old = await store.increment('k');
      expect(old.totalHits).toBe(3);

      await expireAll();
      expect(await store.get('k')).toBeUndefined();
      const renewed = await store.increment('k');

      expect(renewed.totalHits).toBe(1);
      expect(renewed.resetTime?.getTime()).toBeGreaterThan(Date.now() + 9 * MINUTE);
      expect(await rows()).toHaveLength(1);
    });

    it('decrement no toca una ventana ya caducada', async () => {
      const store = makeStore(poolA);
      await store.increment('k');
      await store.increment('k');
      await expireAll();

      await store.decrement('k');

      expect((await rows())[0]?.hits).toBe(2);
    });

    it('limitadores y claves distintos no comparten contador', async () => {
      const login = makeStore(poolA, 'login_ip');
      const register = makeStore(poolA, 'register_ip');

      await login.increment('203.0.113.7');
      await login.increment('203.0.113.7');
      const other = await register.increment('203.0.113.7');
      const otherKey = await login.increment('203.0.113.8');

      expect(other.totalHits).toBe(1);
      expect(otherKey.totalHits).toBe(1);
      expect((await login.get('203.0.113.7'))?.totalHits).toBe(2);
      expect(await rows()).toHaveLength(3);
    });
  });

  describe('varias instancias', () => {
    it('dos almacenes con pools distintos comparten el mismo contador', async () => {
      const a = makeStore(poolA);
      const b = makeStore(poolB);

      expect((await a.increment('ana@example.com|203.0.113.7')).totalHits).toBe(1);
      expect((await b.increment('ana@example.com|203.0.113.7')).totalHits).toBe(2);
      expect((await a.increment('ana@example.com|203.0.113.7')).totalHits).toBe(3);
      expect((await b.get('ana@example.com|203.0.113.7'))?.totalHits).toBe(3);
    });

    it('incrementos concurrentes desde dos instancias no pierden ninguno', async () => {
      const a = makeStore(poolA);
      const b = makeStore(poolB);
      const N = 40;

      const results = await Promise.all(
        Array.from({ length: N }, (_unused, i) => (i % 2 === 0 ? a : b).increment('carrera')),
      );

      // Cada incremento recibió un valor distinto: 1..N exactamente, sin repeticiones ni saltos.
      expect(results.map((r) => r.totalHits).sort((x, y) => x - y)).toEqual(
        Array.from({ length: N }, (_unused, i) => i + 1),
      );
      expect((await a.get('carrera'))?.totalHits).toBe(N);
      expect(await rows()).toHaveLength(1);
    });

    it('la expiración concurrente tampoco pierde ni duplica incrementos', async () => {
      const a = makeStore(poolA);
      const b = makeStore(poolB);
      await a.increment('k');
      await a.increment('k');
      await expireAll();

      const results = await Promise.all(
        Array.from({ length: 20 }, (_unused, i) => (i % 2 === 0 ? a : b).increment('k')),
      );

      // La ventana nueva empieza una sola vez: 1..20.
      expect(results.map((r) => r.totalHits).sort((x, y) => x - y)).toEqual(
        Array.from({ length: 20 }, (_unused, i) => i + 1),
      );
    });
  });

  describe('privacidad y restricciones de la tabla', () => {
    it('solo guarda hashes: ni la IP ni el correo aparecen en claro en ninguna columna', async () => {
      const store = makeStore(poolA);
      await store.increment('ana@example.com|203.0.113.7');

      const stored = await rows();
      expect(stored).toHaveLength(1);
      expect(stored[0]?.key_hash).toHaveLength(32);
      expect(stored[0]?.key_hash.equals(store.keyHash('ana@example.com|203.0.113.7'))).toBe(true);
      const dump = await poolA.query<{ t: string }>('SELECT t::text AS t FROM rate_limits t');
      expect(dump.rows[0]?.t).not.toContain('ana@example.com');
      expect(dump.rows[0]?.t).not.toContain('203.0.113.7');
      const columns = await poolA.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'rate_limits' ORDER BY ordinal_position`,
      );
      expect(columns.rows.map((c) => c.column_name)).toEqual(['key_hash', 'hits', 'reset_at']);
    });

    it('la base de datos rechaza contadores negativos y claves que no son un hash de 32 bytes', async () => {
      await expect(
        poolA.query("INSERT INTO rate_limits VALUES ($1, -1, now() + interval '1 minute')", [
          Buffer.alloc(32, 1),
        ]),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        poolA.query("INSERT INTO rate_limits VALUES ($1, 1, now() + interval '1 minute')", [
          Buffer.from('corta'),
        ]),
      ).rejects.toMatchObject({ code: '23514' });
    });
  });

  describe('limpieza', () => {
    it('purgeExpiredRateLimits borra solo las ventanas caducadas y devuelve cuántas', async () => {
      const store = makeStore(poolA);
      await store.increment('a');
      await store.increment('b');
      await store.increment('c');
      await poolA.query(
        "UPDATE rate_limits SET reset_at = now() - interval '1 hour' WHERE key_hash IN ($1, $2)",
        [store.keyHash('a'), store.keyHash('b')],
      );

      expect(await purgeExpiredRateLimits(poolA)).toBe(2);

      expect(await rows()).toHaveLength(1);
      expect((await store.get('c'))?.totalHits).toBe(1);
      expect(await purgeExpiredRateLimits(poolA)).toBe(0);
    });
  });

  describe('fallo de PostgreSQL', () => {
    it('con la base de datos inaccesible, increment lanza RateLimitStoreError (fail-closed)', async () => {
      const dead = await openTestPool();
      const store = makeStore(dead);
      await dead.end();

      await expect(store.increment('k')).rejects.toBeInstanceOf(RateLimitStoreError);
      await expect(store.decrement('k')).resolves.toBeUndefined();
    });
  });

  describe('aplicación: dos instancias con el mismo límite', () => {
    const USER = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'ana@example.com' };
    const CREDENTIALS = { email: 'ana@example.com', password: 'una-clave-larga-123' };

    const loginOk = (): LoginResult => ({
      ok: true,
      user: USER,
      session: {
        sessionId: generateSessionId(),
        csrfToken: generateCsrfToken(),
        expiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000),
      },
    });

    const buildInstance = (pool: pg.Pool, limits: Partial<typeof unlimitedRateLimits>) => {
      const lines: string[] = [];
      const securityLogger = createSecurityLogger({
        info: (l) => lines.push(l),
        warn: (l) => lines.push(l),
      });
      const authService = {
        register: vi.fn<AuthService['register']>(),
        login: vi
          .fn<AuthService['login']>()
          .mockResolvedValue({ ok: false, error: 'INVALID_CREDENTIALS' }),
        logout: vi.fn<AuthService['logout']>().mockResolvedValue(undefined),
        resolveSession: vi.fn<AuthService['resolveSession']>(),
      };
      const verificationService = {
        deliver: vi.fn<VerificationService['deliver']>().mockResolvedValue({ delivered: true }),
        requestResend: vi.fn<VerificationService['requestResend']>(),
        verify: vi
          .fn<VerificationService['verify']>()
          .mockResolvedValue({ ok: false, error: 'INVALID_TOKEN' }),
        drain: vi.fn<VerificationService['drain']>().mockResolvedValue(undefined),
      };
      const app = createApp(
        testAppDeps({
          checkDatabase: async () => true,
          authService,
          verificationService,
          securityLogger,
          rateLimits: { ...unlimitedRateLimits, ...limits },
          rateLimitStoreFactory: createPostgresRateLimitStoreFactory({
            db: pool,
            hashKey: HASH_KEY,
            logger: securityLogger,
          }),
        }),
      );
      return { app, authService, lines };
    };

    type App = ReturnType<typeof buildInstance>['app'];

    const post = (app: App, path: string, body: unknown) =>
      request(app)
        .post(path)
        .set('Origin', TEST_APP_ORIGIN)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify(body));

    const totalHits = async (): Promise<number> =>
      (await poolA.query<{ n: number }>('SELECT coalesce(sum(hits), 0)::int AS n FROM rate_limits'))
        .rows[0]?.n ?? 0;

    // Los decrementos de skipSuccessfulRequests se hacen tras terminar la respuesta, sin esperarlos.
    const waitForTotalHits = async (expected: number): Promise<void> => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if ((await totalHits()) === expected) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(await totalHits()).toBe(expected);
    };

    it('límite de 5 intentos repartidos entre dos instancias: el sexto recibe 429', async () => {
      const limits = { loginPerIp: { windowMs: MINUTE, limit: 5 } };
      const one = buildInstance(poolA, limits);
      const two = buildInstance(poolB, limits);

      const statuses: number[] = [];
      const apps = [one.app, two.app, one.app, two.app, two.app, one.app, two.app];
      for (const app of apps) {
        statuses.push((await post(app, '/api/auth/login', CREDENTIALS)).status);
      }

      expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429]);
      // El servicio solo se invocó en los 5 intentos permitidos, repartidos entre ambas.
      expect(
        one.authService.login.mock.calls.length + two.authService.login.mock.calls.length,
      ).toBe(5);
      const rejected = await post(one.app, '/api/auth/login', CREDENTIALS);
      expect(rejected.body.error.code).toBe('RATE_LIMITED');
      expect(rejected.headers['retry-after']).toBeDefined();
    });

    it('peticiones concurrentes desde dos instancias: exactamente 5 pasan y el resto recibe 429', async () => {
      const limits = { loginPerIp: { windowMs: MINUTE, limit: 5 } };
      const one = buildInstance(poolA, limits);
      const two = buildInstance(poolB, limits);

      const responses = await Promise.all(
        Array.from({ length: 16 }, (_unused, i) =>
          post(i % 2 === 0 ? one.app : two.app, '/api/auth/login', CREDENTIALS),
        ),
      );

      const statuses = responses.map((r) => r.status);
      expect(statuses.filter((s) => s === 401)).toHaveLength(5);
      expect(statuses.filter((s) => s === 429)).toHaveLength(11);
    });

    it('un login correcto no consume el límite de fallos por correo + IP, también entre instancias', async () => {
      const limits = { loginFailuresPerEmailIp: { windowMs: MINUTE, limit: 3 } };
      const one = buildInstance(poolA, limits);
      const two = buildInstance(poolB, limits);
      let expectedTotal = 0;

      // 2 fallos (uno en cada instancia).
      expect((await post(one.app, '/api/auth/login', CREDENTIALS)).status).toBe(401);
      expect((await post(two.app, '/api/auth/login', CREDENTIALS)).status).toBe(401);
      expectedTotal += 2 /* login_ip */ + 2; /* login_email_ip */
      // 2 aciertos: cuentan en login_ip y su cupo de login_email_ip se devuelve (decrement).
      one.authService.login.mockResolvedValue(loginOk());
      two.authService.login.mockResolvedValue(loginOk());
      expect((await post(one.app, '/api/auth/login', CREDENTIALS)).status).toBe(200);
      expect((await post(two.app, '/api/auth/login', CREDENTIALS)).status).toBe(200);
      expectedTotal += 2 /* login_ip */ + 0; /* login_email_ip: +2 -2 */
      await waitForTotalHits(expectedTotal);

      // El tercer fallo aún cabe (2 fallos + 1) y el cuarto ya no.
      one.authService.login.mockResolvedValue({ ok: false, error: 'INVALID_CREDENTIALS' });
      two.authService.login.mockResolvedValue({ ok: false, error: 'INVALID_CREDENTIALS' });
      expect((await post(two.app, '/api/auth/login', CREDENTIALS)).status).toBe(401);
      const blocked = await post(one.app, '/api/auth/login', CREDENTIALS);
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('RATE_LIMITED');
    });

    it('registro, reenvío y verificación: sus límites funcionan con el almacén de PostgreSQL', async () => {
      const limits = {
        registerPerIp: { windowMs: MINUTE, limit: 1 },
        resendPerIp: { windowMs: MINUTE, limit: 1 },
        verifyPerIp: { windowMs: MINUTE, limit: 1 },
      };
      const one = buildInstance(poolA, limits);
      const two = buildInstance(poolB, limits);

      // El primer intento llega a la ruta (cualquier respuesta que no sea 429) y el segundo, en la otra
      // instancia, ya está limitado.
      const register = { email: 'x', password: 'corta' };
      expect((await post(one.app, '/api/auth/register', register)).status).not.toBe(429);
      expect((await post(two.app, '/api/auth/register', register)).status).toBe(429);

      const resend = { email: 'ana@example.com' };
      expect((await post(one.app, '/api/auth/verification/resend', resend)).status).toBe(202);
      expect((await post(two.app, '/api/auth/verification/resend', resend)).status).toBe(429);

      const verify = { token: 'x' };
      expect((await post(one.app, '/api/auth/verify-email', verify)).status).not.toBe(429);
      expect((await post(two.app, '/api/auth/verify-email', verify)).status).toBe(429);
    });

    it('si PostgreSQL falla, la ruta falla cerrada (500) y el servicio no se invoca', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const dead = await openTestPool();
      const instance = buildInstance(dead, {});
      await dead.end();

      const response = await post(instance.app, '/api/auth/login', CREDENTIALS);

      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe('INTERNAL_ERROR');
      expect(instance.authService.login).not.toHaveBeenCalled();
      expect(instance.lines.join('\n')).toContain('rate_limit_store_failed');
      vi.restoreAllMocks();
    });
  });
});
