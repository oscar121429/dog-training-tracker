import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { healthResponseSchema, livenessResponseSchema } from '@dog-training/shared';
import { createApp } from '../app.js';
import { DEFAULT_RATE_LIMITS } from '../middleware/rateLimit.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';

describe('GET /api/health', () => {
  it('responde 200 con database "up" cuando la comprobación es satisfactoria', async () => {
    const checkDatabase = vi.fn().mockResolvedValue(true);
    const app = createApp(testAppDeps({ checkDatabase }));

    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(healthResponseSchema.parse(response.body)).toEqual({ status: 'ok', database: 'up' });
    expect(checkDatabase).toHaveBeenCalledTimes(1);
  });

  it('responde 503 con database "down" cuando la comprobación falla', async () => {
    const app = createApp(testAppDeps({ checkDatabase: vi.fn().mockResolvedValue(false) }));

    const response = await request(app).get('/api/health');

    expect(response.status).toBe(503);
    expect(healthResponseSchema.parse(response.body)).toEqual({
      status: 'error',
      database: 'down',
      message: 'Servicio no disponible',
    });
  });

  it('no filtra detalles internos en la respuesta de error', async () => {
    const app = createApp(testAppDeps({ checkDatabase: vi.fn().mockResolvedValue(false) }));

    const response = await request(app).get('/api/health');

    expect(JSON.stringify(response.body)).not.toMatch(/postgres|password|stack|ECONN/i);
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});

describe('GET /api/health/live (comprobación de vida, la que usará Render)', () => {
  it('responde 200 con exactamente { status: "ok" }', async () => {
    const app = createApp(testAppDeps({ checkDatabase: vi.fn() }));

    const response = await request(app).get('/api/health/live');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(livenessResponseSchema.parse(response.body)).toEqual({ status: 'ok' });
    expect(Object.keys(response.body)).toEqual(['status']); // sin database, versión, uptime…
  });

  it('NO consulta la base de datos: checkDatabase no se llama nunca', async () => {
    const checkDatabase = vi.fn().mockResolvedValue(true);
    const app = createApp(testAppDeps({ checkDatabase }));

    for (let i = 0; i < 5; i += 1) {
      const response = await request(app).get('/api/health/live');
      expect(response.status).toBe(200);
    }

    expect(checkDatabase).not.toHaveBeenCalled();
  });

  it('con la base de datos caída: /live sigue en 200 mientras /api/health da 503 (en la misma aplicación)', async () => {
    const checkDatabase = vi.fn().mockResolvedValue(false);
    const app = createApp(testAppDeps({ checkDatabase }));

    const live = await request(app).get('/api/health/live');
    const status = await request(app).get('/api/health');

    expect(live.status).toBe(200);
    expect(live.body).toEqual({ status: 'ok' });
    expect(status.status).toBe(503);
    expect(healthResponseSchema.parse(status.body)).toEqual({
      status: 'error',
      database: 'down',
      message: 'Servicio no disponible',
    });
    expect(checkDatabase).toHaveBeenCalledTimes(1); // solo la llamó /api/health
  });

  it('con la comprobación de la base de datos COLGADA (nunca responde), /live responde igualmente', async () => {
    // Una caída de red hacia PostgreSQL puede dejar la consulta esperando: /live no debe depender de ella.
    const checkDatabase = vi.fn(() => new Promise<boolean>(() => {}));
    const app = createApp(testAppDeps({ checkDatabase }));

    const response = await request(app).get('/api/health/live').timeout({ response: 1000 });

    expect(response.status).toBe(200);
    expect(checkDatabase).not.toHaveBeenCalled();
  });

  it('con la comprobación de la base de datos lanzando un error, /live responde 200', async () => {
    const checkDatabase = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const app = createApp(testAppDeps({ checkDatabase }));

    const response = await request(app).get('/api/health/live');

    expect(response.status).toBe(200);
    expect(checkDatabase).not.toHaveBeenCalled();
  });

  it('es pública: no exige sesión ni cookie (el servicio de autenticación de la prueba falla si se usa)', async () => {
    const app = createApp(testAppDeps({ checkDatabase: vi.fn() }));

    const response = await request(app).get('/api/health/live').set('Cookie', '');

    expect(response.status).toBe(200);
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('cabeceras: JSON, sin caché, política de la API y cabeceras de seguridad', async () => {
    const app = createApp(testAppDeps({ checkDatabase: vi.fn() }));

    const { headers } = await request(app).get('/api/health/live');

    expect(headers['cache-control']).toBe('no-store');
    expect(headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'");
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-powered-by']).toBeUndefined();
    expect(headers['etag']).toBeDefined(); // Express lo añade; con no-store no se reutiliza
  });

  it('con una web https emite HSTS, como el resto de la API', async () => {
    const { buildHttpConfig } = await import('../config/http.js');
    const app = createApp(
      testAppDeps({
        checkDatabase: vi.fn(),
        httpConfig: buildHttpConfig({ APP_ORIGIN: 'https://app.example.com' }),
      }),
    );

    const { headers } = await request(app).get('/api/health/live');

    expect(headers['strict-transport-security']).toBe('max-age=15552000');
  });

  it('no está sujeta a ningún límite de peticiones (Render la consulta de forma continua)', async () => {
    // Con los límites reales (no los ilimitados de las pruebas): 60 consultas seguidas, todas 200.
    const app = createApp(testAppDeps({ checkDatabase: vi.fn(), rateLimits: DEFAULT_RATE_LIMITS }));

    const statuses: number[] = [];
    for (let i = 0; i < 60; i += 1) {
      statuses.push((await request(app).get('/api/health/live')).status);
    }

    expect(new Set(statuses)).toEqual(new Set([200]));
  });

  it('admite barra final, consulta, HEAD y otras mayúsculas (como cualquier ruta de la API)', async () => {
    const app = createApp(testAppDeps({ checkDatabase: vi.fn() }));

    expect((await request(app).get('/api/health/live/')).status).toBe(200);
    expect((await request(app).get('/api/health/live?x=1')).status).toBe(200);
    expect((await request(app).get('/API/Health/Live')).status).toBe(200);
    const head = await request(app).head('/api/health/live');
    expect(head.status).toBe(200);
    expect(head.text ?? '').toBe('');
  });

  it('solo existe por GET/HEAD: con otros métodos y rutas parecidas no responde 200', async () => {
    const app = createApp(testAppDeps({ checkDatabase: vi.fn() }));

    // Los métodos que cambian estado exigen Origin (comprobación global de la API).
    const noOrigin = await request(app).post('/api/health/live');
    expect(noOrigin.status).toBe(403);
    for (const method of ['post', 'put', 'delete'] as const) {
      const response = await request(app)
        [method]('/api/health/live')
        .set('Origin', TEST_APP_ORIGIN);
      expect(response.status, method).toBe(404);
    }
    for (const url of ['/api/health/livez', '/api/health/live/x', '/api/health/liv', '/api/live']) {
      const response = await request(app).get(url);
      expect(response.status, url).toBe(404);
      expect(response.body).toEqual({
        error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
      });
    }
  });
});

describe('GET /api/health/live con la web servida por Express', () => {
  let distDir: string;

  beforeAll(() => {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dogapp-live-'));
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><div id="root">web</div>');
  });

  afterAll(() => {
    fs.rmSync(distDir, { recursive: true, force: true });
  });

  it('es JSON de la API, no la página de la aplicación, y /api/health no cambia', async () => {
    const app = createApp(
      testAppDeps({ checkDatabase: vi.fn().mockResolvedValue(true), clientDistDir: distDir }),
    );

    const live = await request(app).get('/api/health/live');
    const health = await request(app).get('/api/health');
    const page = await request(app).get('/');

    expect(live.status).toBe(200);
    expect(live.headers['content-type']).toMatch(/application\/json/);
    expect(live.text).not.toContain('<div id="root">');
    expect(live.headers['content-security-policy']).toBe(
      "default-src 'none';frame-ancestors 'none'",
    );
    expect(health.body).toEqual({ status: 'ok', database: 'up' });
    expect(page.text).toContain('<div id="root">'); // la web sigue sirviéndose
  });

  it('con la base de datos caída la web y /live siguen respondiendo; solo /api/health da 503', async () => {
    const checkDatabase = vi.fn().mockResolvedValue(false);
    const app = createApp(testAppDeps({ checkDatabase, clientDistDir: distDir }));

    expect((await request(app).get('/api/health/live')).status).toBe(200);
    expect((await request(app).get('/')).status).toBe(200);
    expect((await request(app).get('/login')).status).toBe(200);
    expect((await request(app).get('/api/health')).status).toBe(503);
  });
});

describe('rutas desconocidas', () => {
  it('responde 404 con el formato de error estándar', async () => {
    const app = createApp(testAppDeps({ checkDatabase: vi.fn() }));

    const response = await request(app).get('/api/no-existe');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
    });
  });
});
