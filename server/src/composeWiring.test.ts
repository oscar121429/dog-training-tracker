import type pg from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDependencies } from './app.js';
import { createApp } from './app.js';
import type { BackgroundTasks } from './auth/backgroundTasks.js';
import { composeApp } from './compose.js';
import { loadEnv } from './config/env.js';
import { createSecurityLogger } from './logging/securityLog.js';
import { PostgresRateLimitStore } from './middleware/postgresRateLimitStore.js';

// Comprueba QUÉ se le pasa a createApp (la aplicación de Express está simulada).
vi.mock('./app.js', () => ({ createApp: vi.fn(() => ({ fake: 'app' })) }));

const env = loadEnv({
  DATABASE_URL: 'postgresql://usuario:clave@localhost:5432/base_de_pruebas',
  APP_ORIGIN: 'http://localhost:5173',
});
const pool = { query: vi.fn() } as unknown as pg.Pool;
const logger = createSecurityLogger({ info: () => {}, warn: () => {} });

const depsOfLastCall = (): AppDependencies => {
  const call = vi.mocked(createApp).mock.calls.at(-1);
  if (!call) throw new Error('createApp no se llamó');
  return call[0];
};

beforeEach(() => {
  vi.mocked(createApp).mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('composeApp: cableado hacia createApp', () => {
  it('devuelve la aplicación y el servicio de verificación', async () => {
    const result = await composeApp({ env, pool, securityLogger: logger });

    expect(result.app).toEqual({ fake: 'app' });
    expect(typeof result.verificationService.requestResend).toBe('function');
  });

  it('pasa el origen, el registrador y los límites en PostgreSQL con prefijo por limitador', async () => {
    await composeApp({ env, pool, securityLogger: logger });
    const deps = depsOfLastCall();

    expect(deps.httpConfig.appOrigin).toBe('http://localhost:5173');
    expect(deps.httpConfig.registrationOpen).toBe(false);
    expect(deps.securityLogger).toBe(logger);
    const store = deps.rateLimitStoreFactory?.('login_ip', { windowMs: 1000 });
    expect(store).toBeInstanceOf(PostgresRateLimitStore);
    expect(store?.prefix).toBe('login_ip:');
  });

  it('pasa clientDistDir solo si se indica (el servidor de larga duración; en Vercel lo sirve el CDN)', async () => {
    await composeApp({ env, pool, securityLogger: logger });
    expect(depsOfLastCall().clientDistDir).toBeUndefined();

    await composeApp({ env, pool, securityLogger: logger, clientDistDir: '/ruta/client/dist' });
    expect(depsOfLastCall().clientDistDir).toBe('/ruta/client/dist');
  });

  it('pasa onLoginSucceeded solo si se indica, y es el mismo gancho', async () => {
    await composeApp({ env, pool, securityLogger: logger });
    expect('onLoginSucceeded' in depsOfLastCall()).toBe(false);

    const hook = vi.fn();
    await composeApp({ env, pool, securityLogger: logger, onLoginSucceeded: hook });
    expect(depsOfLastCall().onLoginSucceeded).toBe(hook);
  });

  it('el servicio de verificación usa las tareas en segundo plano recibidas', async () => {
    const background: BackgroundTasks = { run: vi.fn(), drain: vi.fn(async () => {}), pending: 0 };

    const { verificationService } = await composeApp({
      env,
      pool,
      securityLogger: logger,
      background,
    });
    verificationService.requestResend('ana@example.com');

    expect(background.run).toHaveBeenCalledTimes(1);
  });
});
