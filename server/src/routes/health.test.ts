import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { healthResponseSchema } from '@dog-training/shared';
import { createApp } from '../app.js';
import { testAppDeps } from '../testing/testApp.js';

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
