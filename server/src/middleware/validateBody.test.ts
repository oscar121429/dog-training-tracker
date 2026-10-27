import { apiErrorResponseSchema, registerRequestSchema } from '@dog-training/shared';
import express, { type Response } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createSecurityLogger } from '../logging/securityLog.js';
import { withValidatedBody } from './validateBody.js';

const setup = () => {
  const lines: string[] = [];
  const logger = createSecurityLogger({ info: (l) => lines.push(l), warn: (l) => lines.push(l) });
  const handler = vi.fn(
    async (body: { email: string; password: string }, _req: unknown, res: Response) => {
      res.json({ received: { email: body.email } });
    },
  );
  const app = express();
  app.use(express.json());
  app.post('/x', withValidatedBody(registerRequestSchema, logger, handler));
  return { app, lines, handler };
};

const post = (app: express.Express, body: unknown) =>
  request(app).post('/x').set('Content-Type', 'application/json').send(JSON.stringify(body));

const valid = { email: 'ana@example.com', password: 'una-clave-larga-123' };

describe('withValidatedBody', () => {
  it('llama al manejador con los datos validados y normalizados', async () => {
    const { app, handler } = setup();
    const response = await post(app, { email: '  ANA@Example.COM ', password: valid.password });

    expect(response.status).toBe(200);
    expect(handler.mock.calls[0]?.[0]).toEqual({
      email: 'ana@example.com',
      password: valid.password,
    });
  });

  it('sin cuerpo: 400 VALIDATION_ERROR con los errores de cada campo', async () => {
    const { app, handler } = setup();
    const response = await request(app).post('/x').set('Content-Type', 'application/json');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(apiErrorResponseSchema.parse(response.body).error.details).toEqual([
      { path: 'email', message: 'El correo es obligatorio' },
      { path: 'password', message: 'La contraseña es obligatoria' },
    ]);
    expect(handler).not.toHaveBeenCalled();
  });

  it('un cuerpo que no es un objeto (un array) da un mensaje fijo, sin el texto de Zod', async () => {
    const { app, handler } = setup();
    const response = await post(app, ['ana@example.com', 'una-clave-larga-123']);

    expect(response.status).toBe(400);
    expect(response.body.error.details).toEqual([
      { path: '', message: 'El cuerpo debe ser un objeto JSON' },
    ]);
    expect(JSON.stringify(response.body)).not.toContain('ana@example.com');
    expect(handler).not.toHaveBeenCalled();
  });

  it('indica el campo de cada error', async () => {
    const { app } = setup();
    const response = await post(app, { email: 'mal', password: 'corta' });

    const parsed = apiErrorResponseSchema.parse(response.body);
    expect(parsed.error.code).toBe('VALIDATION_ERROR');
    expect(parsed.error.message).toBe('Los datos enviados no son válidos');
    expect(parsed.error.details?.map((d) => d.path).sort()).toEqual(['email', 'password']);
  });

  it('campos que faltan o de tipo erróneo', async () => {
    const { app, handler } = setup();
    for (const body of [
      {},
      { email: valid.email },
      { password: valid.password },
      { email: 1, password: [] },
    ]) {
      expect((await post(app, body)).status).toBe(400);
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('un campo desconocido da un mensaje fijo y no nombra la clave enviada', async () => {
    const { app, handler } = setup();
    const response = await post(app, { ...valid, isAdmin: true, 'clave-rara-xyz': 1 });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toEqual([{ path: '', message: 'Campo no permitido' }]);
    expect(JSON.stringify(response.body)).not.toContain('isAdmin');
    expect(JSON.stringify(response.body)).not.toContain('clave-rara-xyz');
    expect(handler).not.toHaveBeenCalled();
  });

  it('nunca refleja los valores enviados (ni el correo ni la contraseña)', async () => {
    const { app } = setup();
    const response = await post(app, {
      email: 'esto-no-es-un-correo-secreto',
      password: 'corta-secreta',
    });

    const text = JSON.stringify(response.body);
    expect(text).not.toContain('esto-no-es-un-correo-secreto');
    expect(text).not.toContain('corta-secreta');
    expect(text).not.toMatch(/received|expected|Invalid input/i);
  });

  it('el registro de seguridad no contiene los datos enviados', async () => {
    const { app, lines } = setup();
    await post(app, { email: 'esto-no-es-un-correo-secreto', password: 'corta-secreta' });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      event: 'validation_failed',
      status: 400,
      path: '/x',
    });
    expect(lines[0]).not.toContain('secreto');
  });
});
