import type pg from 'pg';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BackgroundTasks } from './auth/backgroundTasks.js';
import { composeApp, createMailer } from './compose.js';
import { loadEnv } from './config/env.js';
import { createSecurityLogger } from './logging/securityLog.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const baseEnv = { DATABASE_URL: 'postgresql://usuario:clave@localhost:5432/base_de_pruebas' };
const ORIGIN = 'http://localhost:5173';

type QueryFn = (sql: string, values?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>;

// Pool simulado: sin base de datos real. Responde a los contadores de límites y a «no hay filas» en lo demás.
const fakePool = (impl?: QueryFn) => {
  const query = vi.fn<QueryFn>(
    impl ??
      (async (sql) =>
        sql.includes('INSERT INTO rate_limits')
          ? { rows: [{ hits: 1, reset_at: new Date(Date.now() + 60_000) }], rowCount: 1 }
          : { rows: [], rowCount: 0 }),
  );
  return { pool: { query } as unknown as pg.Pool, query };
};

const logger = () => createSecurityLogger({ info: () => {}, warn: () => {} });

const post = (app: Parameters<typeof request>[0], path: string, body: unknown) =>
  request(app)
    .post(path)
    .set('Origin', ORIGIN)
    .set('Content-Type', 'application/json')
    .send(JSON.stringify(body));

describe('composeApp: aplicación real con un pool simulado', () => {
  it('construye una aplicación que responde a /api/health/live sin tocar la base de datos', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { pool, query } = fakePool();
    const { app } = await composeApp({
      env: loadEnv(baseEnv),
      pool,
      securityLogger: logger(),
    });

    const response = await request(app).get('/api/health/live');

    expect(response.status).toBe(200);
    expect(query).not.toHaveBeenCalled();
  });

  it('sin clientDistDir no sirve la web (404 JSON): la sirve el CDN', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { app } = await composeApp({
      env: loadEnv(baseEnv),
      pool: fakePool().pool,
      securityLogger: logger(),
    });

    const response = await request(app).get('/login');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('el registro está cerrado por defecto y se abre con REGISTRATION_OPEN=true', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const closed = await composeApp({
      env: loadEnv(baseEnv),
      pool: fakePool().pool,
      securityLogger: logger(),
    });
    const open = await composeApp({
      env: loadEnv({ ...baseEnv, REGISTRATION_OPEN: 'true' }),
      pool: fakePool().pool,
      securityLogger: logger(),
    });
    const body = { email: 'x', password: 'corta' };

    const a = await post(closed.app, '/api/auth/register', body);
    const b = await post(open.app, '/api/auth/register', body);

    expect(a.status).toBe(403);
    expect(a.body.error.code).toBe('REGISTRATION_CLOSED');
    // Abierto: llega a la validación (cuerpo inválido), no se rechaza por estar cerrado.
    expect(b.status).toBe(400);
  });

  it('los límites usan el almacén de PostgreSQL (INSERT ... ON CONFLICT con la clave hash)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { pool, query } = fakePool();
    const { app } = await composeApp({
      env: loadEnv({ ...baseEnv, REGISTRATION_OPEN: 'true' }),
      pool,
      securityLogger: logger(),
    });

    const response = await post(app, '/api/auth/login', {
      email: 'ana@example.com',
      password: 'una-clave-larga-123',
    });

    expect(response.status).toBe(401);
    const limiterCalls = query.mock.calls.filter(([sql]) =>
      sql.includes('INSERT INTO rate_limits'),
    );
    expect(limiterCalls.length).toBeGreaterThanOrEqual(2);
    for (const [, values] of limiterCalls) {
      expect(Buffer.isBuffer(values?.[0])).toBe(true);
      expect(JSON.stringify(values)).not.toContain('ana@example.com');
    }
  });

  it('si PostgreSQL falla, las rutas limitadas fallan cerradas (500) sin llegar al servicio', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { pool, query } = fakePool(async () => {
      throw new Error('base de datos caída');
    });
    const { app } = await composeApp({
      env: loadEnv(baseEnv),
      pool,
      securityLogger: logger(),
    });

    const response = await post(app, '/api/auth/login', {
      email: 'ana@example.com',
      password: 'una-clave-larga-123',
    });

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    // Solo se intentó el contador: nunca se consultó la tabla de usuarios.
    expect(query.mock.calls.every(([sql]) => sql.includes('rate_limits'))).toBe(true);
  });

  it('usa las tareas en segundo plano recibidas (waitUntil en Vercel) para el reenvío', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const background: BackgroundTasks = {
      run: vi.fn(),
      drain: vi.fn(async () => {}),
      pending: 0,
    };
    const { app } = await composeApp({
      env: loadEnv(baseEnv),
      pool: fakePool().pool,
      securityLogger: logger(),
      background,
    });

    const response = await post(app, '/api/auth/verification/resend', { email: 'ana@example.com' });

    expect(response.status).toBe(202);
    expect(background.run).toHaveBeenCalledTimes(1);
  });
});

describe('createMailer', () => {
  it('sin Resend ni buzón de desarrollo: no envía nada y avisa sin imprimir valores', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const mailer = createMailer(loadEnv(baseEnv));
    const result = await mailer.send({ to: 'a@example.com', subject: 's', html: 'h', text: 't' });

    expect(result).toEqual({ ok: false, reason: 'not_configured' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('RESEND_API_KEY');
  });

  it('con Resend configurado no avisa de falta de configuración', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    createMailer(
      loadEnv({
        ...baseEnv,
        RESEND_API_KEY: 'r'.repeat(24),
        EMAIL_FROM: 'Evolución Canina <hola@example.com>',
      }),
    );

    expect(warn).not.toHaveBeenCalled();
  });
});
