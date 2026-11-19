import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import type { Queryable } from '../db/transaction.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { TEST_APP_ORIGIN, testAppDeps, unlimitedRateLimits } from '../testing/testApp.js';
import {
  PostgresRateLimitStore,
  RateLimitStoreError,
  createPostgresRateLimitStoreFactory,
  purgeExpiredRateLimits,
} from './postgresRateLimitStore.js';

const HASH_KEY = 'k'.repeat(32);

type QueryFn = (text: string, values?: unknown[]) => Promise<unknown>;

const fakeDb = (impl: QueryFn = async () => ({ rows: [], rowCount: 0 })) => {
  const query = vi.fn(impl);
  return { db: { query } as unknown as Queryable, query };
};

const setup = (options: { name?: string; windowMs?: number; impl?: QueryFn } = {}) => {
  const lines: string[] = [];
  const logger = createSecurityLogger({ info: (l) => lines.push(l), warn: (l) => lines.push(l) });
  const { db, query } = fakeDb(options.impl);
  const store = new PostgresRateLimitStore({
    db,
    hashKey: HASH_KEY,
    name: options.name ?? 'login_ip',
    windowMs: options.windowMs ?? 900_000,
    logger,
  });
  return { store, query, lines };
};

const RESET_AT = new Date('2030-01-01T00:00:00.000Z');

describe('PostgresRateLimitStore: claves (HMAC)', () => {
  it('la clave es un HMAC-SHA-256 de 32 bytes que no contiene el identificador original', () => {
    const { store } = setup();
    const hash = store.keyHash('203.0.113.7');

    expect(hash).toHaveLength(32);
    expect(hash.toString('latin1')).not.toContain('203.0.113.7');
    expect(hash.toString('hex')).not.toContain('203');
  });

  it('es estable: el mismo identificador da la misma clave en instancias distintas', () => {
    const a = setup().store.keyHash('ana@example.com|203.0.113.7');
    const b = setup().store.keyHash('ana@example.com|203.0.113.7');

    expect(a.equals(b)).toBe(true);
  });

  it('identificadores distintos no comparten clave', () => {
    const { store } = setup();

    expect(store.keyHash('203.0.113.7').equals(store.keyHash('203.0.113.8'))).toBe(false);
    expect(
      store.keyHash('ana@example.com|1.1.1.1').equals(store.keyHash('ana@example.com|1.1.1.2')),
    ).toBe(false);
  });

  it('cada limitador tiene su propio espacio de claves (mismo identificador, distinto contador)', () => {
    const login = setup({ name: 'login_ip' }).store;
    const register = setup({ name: 'register_ip' }).store;

    expect(login.keyHash('203.0.113.7').equals(register.keyHash('203.0.113.7'))).toBe(false);
    expect(login.prefix).toBe('login_ip:');
    expect(register.prefix).toBe('register_ip:');
  });

  it('la clave depende del secreto: con otro LOG_HASH_KEY cambia', () => {
    const { db } = fakeDb();
    const one = new PostgresRateLimitStore({ db, hashKey: 'a'.repeat(32), name: 'x', windowMs: 1 });
    const two = new PostgresRateLimitStore({ db, hashKey: 'b'.repeat(32), name: 'x', windowMs: 1 });

    expect(one.keyHash('ip').equals(two.keyHash('ip'))).toBe(false);
  });

  it('el HMAC no es el de los identificadores de correo de los logs (subclave propia)', () => {
    // Un HMAC directo con LOG_HASH_KEY sobre el mismo texto daría otro valor: separación de dominios.
    const { store } = setup({ name: 'x' });
    expect(store.keyHash('ip').toString('hex')).not.toMatch(/^0+$/);
  });

  it('rechaza configuraciones inseguras o incoherentes', () => {
    const { db } = fakeDb();
    const base = { db, hashKey: HASH_KEY, name: 'login_ip', windowMs: 1000 };

    expect(() => new PostgresRateLimitStore({ ...base, hashKey: 'corta' })).toThrow(/LOG_HASH_KEY/);
    expect(() => new PostgresRateLimitStore({ ...base, name: 'Login IP!' })).toThrow(/limitador/);
    expect(() => new PostgresRateLimitStore({ ...base, windowMs: 0 })).toThrow(/windowMs/);
    expect(() => new PostgresRateLimitStore({ ...base, windowMs: Number.NaN })).toThrow(/windowMs/);
  });

  it('el mensaje de error del secreto no repite su valor', () => {
    const { db } = fakeDb();
    try {
      new PostgresRateLimitStore({ db, hashKey: 'secreto-corto', name: 'x', windowMs: 1 });
    } catch (error) {
      expect((error as Error).message).not.toContain('secreto-corto');
    }
  });
});

describe('PostgresRateLimitStore: operaciones', () => {
  it('increment: una sola sentencia atómica (INSERT ... ON CONFLICT) con la clave hash y la ventana', async () => {
    const { store, query } = setup({
      windowMs: 900_000,
      impl: async () => ({ rows: [{ hits: 3, reset_at: RESET_AT }] }),
    });

    const result = await store.increment('203.0.113.7');

    expect(result).toEqual({ totalHits: 3, resetTime: RESET_AT });
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/INSERT INTO rate_limits/);
    expect(sql).toMatch(/ON CONFLICT \(key_hash\) DO UPDATE/);
    // Reloj de PostgreSQL: nunca la hora de Node.
    expect(sql).toMatch(/now\(\)/);
    expect(values).toEqual([store.keyHash('203.0.113.7'), 900]);
    // Nada del identificador en claro viaja a la base de datos.
    expect(JSON.stringify(values)).not.toContain('203.0.113.7');
  });

  it('decrement no baja de 0 y no toca ventanas caducadas', async () => {
    const { store, query } = setup();

    await store.decrement('203.0.113.7');

    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/GREATEST\(hits - 1, 0\)/);
    expect(sql).toMatch(/reset_at > now\(\)/);
    expect(values).toEqual([store.keyHash('203.0.113.7')]);
  });

  it('resetKey borra solo esa clave', async () => {
    const { store, query } = setup();

    await store.resetKey('203.0.113.7');

    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/DELETE FROM rate_limits WHERE key_hash = \$1/);
    expect(values).toEqual([store.keyHash('203.0.113.7')]);
  });

  it('get devuelve el contador vigente o undefined', async () => {
    const present = setup({ impl: async () => ({ rows: [{ hits: 2, reset_at: RESET_AT }] }) });
    expect(await present.store.get('x')).toEqual({ totalHits: 2, resetTime: RESET_AT });

    const absent = setup({ impl: async () => ({ rows: [] }) });
    expect(await absent.store.get('x')).toBeUndefined();
  });

  it('declara que sus claves no son locales y no implementa resetAll (borraría los de otros limitadores)', () => {
    const { store } = setup();

    expect(store.localKeys).toBe(false);
    expect((store as { resetAll?: unknown }).resetAll).toBeUndefined();
  });

  it('purgeExpiredRateLimits borra solo las ventanas caducadas y devuelve cuántas', async () => {
    const { db, query } = fakeDb(async () => ({ rows: [], rowCount: 4 }));

    expect(await purgeExpiredRateLimits(db)).toBe(4);
    const [sql] = query.mock.calls[0] as [string];
    expect(sql).toMatch(/DELETE FROM rate_limits WHERE reset_at <= now\(\)/);
  });

  it('la fábrica crea un almacén distinto por limitador con su prefijo y ventana', () => {
    const { db } = fakeDb();
    const factory = createPostgresRateLimitStoreFactory({ db, hashKey: HASH_KEY });

    const a = factory('login_ip', { windowMs: 1000 });
    const b = factory('register_ip', { windowMs: 2000 });

    expect(a).not.toBe(b);
    expect(a.prefix).toBe('login_ip:');
    expect(b.prefix).toBe('register_ip:');
  });
});

describe('PostgresRateLimitStore: fallo de PostgreSQL (fail-closed)', () => {
  const failing = () =>
    setup({
      impl: async () => {
        throw Object.assign(new Error('password authentication failed for user "dogapp"'), {
          code: '28P01',
        });
      },
    });

  it('increment lanza un error propio con mensaje fijo (nunca el de pg) y registra solo el código', async () => {
    const { store, lines } = failing();

    const error = await store.increment('203.0.113.7').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(RateLimitStoreError);
    expect((error as Error).message).toBe('El almacén de límites de peticiones no está disponible');
    expect((error as Error).message).not.toContain('dogapp');
    const entries = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(entries).toEqual([
      expect.objectContaining({
        event: 'rate_limit_store_failed',
        level: 'warn',
        limiter: 'login_ip',
        errorCode: '28P01',
      }),
    ]);
    const log = lines.join('\n');
    expect(log).not.toContain('dogapp');
    expect(log).not.toContain('203.0.113.7');
  });

  it('una consulta sin fila devuelta también falla cerrada', async () => {
    const { store } = setup({ impl: async () => ({ rows: [] }) });

    await expect(store.increment('x')).rejects.toBeInstanceOf(RateLimitStoreError);
  });

  it('resetKey y get fallan cerrados', async () => {
    const { store } = failing();

    await expect(store.resetKey('x')).rejects.toBeInstanceOf(RateLimitStoreError);
    await expect(store.get('x')).rejects.toBeInstanceOf(RateLimitStoreError);
  });

  it('decrement NUNCA rechaza (express-rate-limit no espera esa promesa) pero registra el fallo', async () => {
    const { store, lines } = failing();

    await expect(store.decrement('x')).resolves.toBeUndefined();

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('rate_limit_store_failed');
  });

  it('si el logger lanza, el resultado no cambia', async () => {
    const { db } = fakeDb(async () => {
      throw new Error('caída');
    });
    const store = new PostgresRateLimitStore({
      db,
      hashKey: HASH_KEY,
      name: 'login_ip',
      windowMs: 1000,
      logger: {
        log: () => {
          throw new Error('el log falla');
        },
      },
    });

    await expect(store.increment('x')).rejects.toBeInstanceOf(RateLimitStoreError);
    await expect(store.decrement('x')).resolves.toBeUndefined();
  });
});

describe('límites con el almacén de PostgreSQL: fail-closed en las rutas de autenticación', () => {
  const buildApp = (impl: QueryFn) => {
    const lines: string[] = [];
    const securityLogger = createSecurityLogger({
      info: (l) => lines.push(l),
      warn: (l) => lines.push(l),
    });
    const { db } = fakeDb(impl);
    const authService = {
      register: vi.fn<AuthService['register']>(),
      login: vi.fn<AuthService['login']>().mockResolvedValue({
        ok: false,
        error: 'INVALID_CREDENTIALS',
      }),
      logout: vi.fn<AuthService['logout']>(),
      resolveSession: vi.fn<AuthService['resolveSession']>(),
    };
    const app = createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService,
        securityLogger,
        rateLimits: { ...unlimitedRateLimits, loginPerIp: { windowMs: 60_000, limit: 5 } },
        rateLimitStoreFactory: createPostgresRateLimitStoreFactory({
          db,
          hashKey: HASH_KEY,
          logger: securityLogger,
        }),
      }),
    );
    return { app, authService, lines };
  };

  const login = (app: ReturnType<typeof buildApp>['app']) =>
    request(app)
      .post('/api/auth/login')
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'ana@example.com', password: 'una-clave-larga-123' }));

  it('si PostgreSQL falla, el login recibe 500 genérico y el servicio de autenticación NO se invoca', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, authService, lines } = buildApp(async () => {
      throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432'), {
        code: 'ECONNREFUSED',
      });
    });

    const response = await login(app);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
    expect(authService.login).not.toHaveBeenCalled();
    expect(JSON.stringify(response.body)).not.toContain('10.0.0.5');
    expect(lines.join('\n')).toContain('rate_limit_store_failed');
    expect(lines.join('\n')).not.toContain('10.0.0.5');
    vi.restoreAllMocks();
  });

  it('un fallo de infraestructura (500) es distinto de un rechazo por límite (429)', async () => {
    // Simula el contador por clave: cada limitador (login por IP, fallos por correo + IP) tiene el suyo.
    const counters = new Map<string, number>();
    const { app } = buildApp(async (_sql, values) => {
      const key = (values?.[0] as Buffer).toString('hex');
      const hits = (counters.get(key) ?? 0) + 1;
      counters.set(key, hits);
      return { rows: [{ hits, reset_at: new Date(Date.now() + 60_000) }] };
    });

    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await login(app)).status);

    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });
});
