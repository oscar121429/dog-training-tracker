import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createSecurityLogger } from '../logging/securityLog.js';
import { createRequireJson } from './requireJson.js';

const setup = () => {
  const lines: string[] = [];
  const logger = createSecurityLogger({ info: (l) => lines.push(l), warn: (l) => lines.push(l) });
  const reached = vi.fn();
  const app = express();
  app.use(express.json());
  app.post('/x', createRequireJson(logger), (_req, res) => {
    reached();
    res.json({ ok: true });
  });
  return { app, lines, reached };
};

describe('createRequireJson', () => {
  it.each([
    'application/json',
    'application/json; charset=utf-8',
    'Application/JSON',
    'application/json ;charset=UTF-8',
  ])('acepta Content-Type %s', async (contentType) => {
    const { app, reached } = setup();
    const response = await request(app).post('/x').set('Content-Type', contentType).send('{"a":1}');
    expect(response.status).toBe(200);
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['text/plain', 'a=1'],
    ['application/x-www-form-urlencoded', 'a=1'],
    ['multipart/form-data; boundary=xyz', '--xyz--'],
    ['application/xml', '<a/>'],
    ['application/json-patch+json', '[]'],
    ['application/jsonp', '{}'],
    ['text/json', '{}'],
  ])('rechaza %s con 415', async (contentType, body) => {
    const { app, reached } = setup();
    const response = await request(app).post('/x').set('Content-Type', contentType).send(body);

    expect(response.status).toBe(415);
    expect(response.body).toEqual({
      error: {
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'El tipo de contenido debe ser application/json',
      },
    });
    expect(reached).not.toHaveBeenCalled();
  });

  it('rechaza una petición sin Content-Type', async () => {
    const { app, reached } = setup();
    const response = await request(app).post('/x');
    expect(response.status).toBe(415);
    expect(reached).not.toHaveBeenCalled();
  });

  it('registra el rechazo sin el cuerpo', async () => {
    const { app, lines } = setup();
    await request(app)
      .post('/x')
      .set('Content-Type', 'text/plain')
      .send('password=una-clave-larga-123');
    const entry = JSON.parse(lines[0] ?? '');
    expect(entry).toMatchObject({ event: 'unsupported_media_type', status: 415, path: '/x' });
    expect(lines[0]).not.toContain('una-clave-larga-123');
  });
});
