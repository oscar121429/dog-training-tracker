import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { buildHttpConfig } from '../config/http.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { createOriginCheck } from './originCheck.js';

const config = buildHttpConfig({ APP_ORIGIN: 'http://localhost:5173' });
const ORIGIN = 'http://localhost:5173';

const setup = () => {
  const lines: string[] = [];
  const logger = createSecurityLogger({ info: (l) => lines.push(l), warn: (l) => lines.push(l) });
  const reached = vi.fn();
  const app = express();
  app.use('/api', createOriginCheck(config, logger));
  app.all('/api/x', (_req, res) => {
    reached();
    res.json({ ok: true });
  });
  return { app, lines, reached };
};

describe('createOriginCheck', () => {
  it.each(['post', 'put', 'patch', 'delete'] as const)(
    '%s con el Origin exacto de la web pasa',
    async (method) => {
      const { app, reached } = setup();
      const response = await request(app)[method]('/api/x').set('Origin', ORIGIN);
      expect(response.status).toBe(200);
      expect(reached).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['ausente', undefined],
    ['null', 'null'],
    ['vacío', ''],
    ['otro host', 'https://evil.example'],
    ['otro puerto', 'http://localhost:5174'],
    ['127.0.0.1 en lugar de localhost', 'http://127.0.0.1:5173'],
    ['https en lugar de http', 'https://localhost:5173'],
    ['con barra final', 'http://localhost:5173/'],
    ['en mayúsculas', 'HTTP://LOCALHOST:5173'],
    ['con ruta', 'http://localhost:5173/app'],
    ['con prefijo coincidente', 'http://localhost:5173.evil.example'],
    ['con sufijo coincidente', 'http://evil.example/http://localhost:5173'],
  ])('un POST con Origin %s se rechaza con 403 y no llega al manejador', async (_name, origin) => {
    const { app, reached } = setup();
    const req = request(app).post('/api/x');
    const response = await (origin === undefined ? req : req.set('Origin', origin));

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Origen no permitido' },
    });
    expect(reached).not.toHaveBeenCalled();
  });

  it('no devuelve en la respuesta el valor del Origin recibido', async () => {
    const { app } = setup();
    const response = await request(app).post('/api/x').set('Origin', 'https://evil.example');
    expect(JSON.stringify(response.body)).not.toContain('evil.example');
    expect(JSON.stringify(response.headers)).not.toContain('evil.example');
  });

  it('los métodos seguros (GET, HEAD, OPTIONS) no se comprueban', async () => {
    const { app, reached } = setup();
    expect((await request(app).get('/api/x')).status).toBe(200);
    expect((await request(app).head('/api/x')).status).toBe(200);
    expect((await request(app).options('/api/x')).status).toBe(200);
    expect(reached).toHaveBeenCalledTimes(3);
  });

  it('comprueba el Origin antes de procesar el cuerpo', async () => {
    const reached = vi.fn();
    const app = express();
    app.use('/api', createOriginCheck(config, createSecurityLogger({ info() {}, warn() {} })));
    app.use(express.json());
    app.post('/api/x', (_req, res) => {
      reached();
      res.json({});
    });
    // JSON mal formado + Origin ajeno: gana el 403, no el 400 del parser.
    const response = await request(app)
      .post('/api/x')
      .set('Origin', 'https://evil.example')
      .set('Content-Type', 'application/json')
      .send('{mal formado');
    expect(response.status).toBe(403);
    expect(reached).not.toHaveBeenCalled();
  });

  it('registra el rechazo con ruta, método y origen, sin cabeceras ni cuerpo', async () => {
    const { app, lines } = setup();
    await request(app)
      .post('/api/x?token=secreto')
      .set('Origin', 'https://evil.example')
      .set('Cookie', 'dogapp_sid=AAAA')
      .send({ password: 'una-clave-larga-123' });

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? '');
    expect(entry).toMatchObject({
      event: 'origin_rejected',
      level: 'warn',
      method: 'POST',
      path: '/api/x',
      status: 403,
      origin: 'https://evil.example',
    });
    for (const secret of ['secreto', 'dogapp_sid', 'AAAA', 'una-clave-larga-123']) {
      expect(lines[0]).not.toContain(secret);
    }
  });
});
