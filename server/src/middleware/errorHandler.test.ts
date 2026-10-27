import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';

const app = createApp(testAppDeps({ checkDatabase: vi.fn().mockResolvedValue(true) }));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('errores del cuerpo de la petición', () => {
  it('responde 400 con formato estándar ante JSON mal formado', async () => {
    const response = await request(app)
      .post('/api/health')
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send('{"secreto": ');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'INVALID_JSON', message: 'JSON mal formado' },
    });
  });

  it('no filtra el mensaje interno del parser ni trazas', async () => {
    const response = await request(app)
      .post('/api/health')
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send('{"secreto": ');

    const body = JSON.stringify(response.body);
    expect(body).not.toMatch(/Unexpected|position|JSON\.parse|SyntaxError|node_modules|at \w+/);
    expect(Object.keys(response.body)).toEqual(['error']);
    expect(Object.keys(response.body.error).sort()).toEqual(['code', 'message']);
  });

  it('responde 413 con formato estándar si el cuerpo supera 100 kB', async () => {
    const payload = JSON.stringify({ data: 'a'.repeat(101 * 1024) });

    const response = await request(app)
      .post('/api/health')
      .set('Origin', TEST_APP_ORIGIN)
      .set('Content-Type', 'application/json')
      .send(payload);

    expect(response.status).toBe(413);
    expect(response.body).toEqual({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'El cuerpo de la petición supera el tamaño máximo permitido',
      },
    });
  });

  it('un Origin no permitido se rechaza con 403 antes de procesar el cuerpo (ni 400 ni 413)', async () => {
    const malformed = await request(app)
      .post('/api/health')
      .set('Origin', 'https://evil.example')
      .set('Content-Type', 'application/json')
      .send('{"secreto": ');
    const oversized = await request(app)
      .post('/api/health')
      .set('Origin', 'https://evil.example')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ data: 'a'.repeat(101 * 1024) }));

    for (const response of [malformed, oversized]) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    }
  });

  it('acepta un cuerpo JSON válido por debajo del límite (llega al 404 de ruta)', async () => {
    const response = await request(app)
      .post('/api/health')
      .set('Origin', TEST_APP_ORIGIN)
      .send({ data: 'a'.repeat(1024) });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});

describe('errores internos desconocidos', () => {
  it('siguen devolviendo 500 genérico sin exponer el mensaje', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failingApp = createApp(
      testAppDeps({
        checkDatabase: vi.fn().mockRejectedValue(new Error('password=hunter2 host=db.interno')),
      }),
    );

    const response = await request(failingApp).get('/api/health');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
    expect(JSON.stringify(response.body)).not.toMatch(/hunter2|db\.interno/);
    expect(consoleError).toHaveBeenCalled();
  });

  it('no trata como 4xx un error desconocido que lleve un status 4xx', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = Object.assign(new Error('detalle interno'), { status: 400 });
    const failingApp = createApp(testAppDeps({ checkDatabase: vi.fn().mockRejectedValue(error) }));

    const response = await request(failingApp).get('/api/health');

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
  });
});

describe('otros errores de cliente del parser', () => {
  const cases = [
    { type: 'charset.unsupported', status: 415, code: 'UNSUPPORTED_MEDIA_TYPE' },
    { type: 'encoding.unsupported', status: 415, code: 'UNSUPPORTED_MEDIA_TYPE' },
    { type: 'request.aborted', status: 400, code: 'BAD_REQUEST' },
    { type: 'request.size.invalid', status: 400, code: 'BAD_REQUEST' },
  ];

  it.each(cases)(
    '$type responde $status con formato estándar y sin mensaje interno',
    async ({ type, status, code }) => {
      // Se simula el error que emitiría el parser para comprobar la traducción a 4xx.
      const parserError = Object.assign(new Error('detalle interno: charset "UTF-7" en /srv/app'), {
        type,
        status,
      });
      const failingApp = createApp(
        testAppDeps({ checkDatabase: vi.fn().mockRejectedValue(parserError) }),
      );
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      const response = await request(failingApp).get('/api/health');

      expect(response.status).toBe(status);
      expect(Object.keys(response.body)).toEqual(['error']);
      expect(Object.keys(response.body.error).sort()).toEqual(['code', 'message']);
      expect(response.body.error.code).toBe(code);
      expect(JSON.stringify(response.body)).not.toMatch(/detalle interno|UTF-7|\/srv\/app/);
      expect(consoleError).not.toHaveBeenCalled();
    },
  );

  it('ignora un status no 4xx del error y usa el predeterminado del tipo', async () => {
    const parserError = Object.assign(new Error('x'), { type: 'request.aborted', status: 500 });
    const failingApp = createApp(
      testAppDeps({ checkDatabase: vi.fn().mockRejectedValue(parserError) }),
    );

    const response = await request(failingApp).get('/api/health');

    expect(response.status).toBe(400);
  });
});
