import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { generateCsrfToken } from '../auth/sessionTokens.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { errorHandler } from './errorHandler.js';
import { createRequireCsrf } from './requireCsrf.js';

const USER_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const SESSION_TOKEN = generateCsrfToken();

const setup = (options: { withAuth?: boolean } = {}) => {
  const lines: string[] = [];
  const logger = createSecurityLogger({ info: (l) => lines.push(l), warn: (l) => lines.push(l) });
  const reached = vi.fn();
  const app = express();
  if (options.withAuth !== false) {
    app.use((_req, res, next) => {
      res.locals.auth = {
        user: { id: USER_ID, email: 'ana@example.com' },
        csrfToken: SESSION_TOKEN,
        expiresAt: new Date(Date.now() + 3600_000),
      };
      next();
    });
  }
  app.use(createRequireCsrf(logger));
  app.all('/x', (_req, res) => {
    reached();
    res.json({ ok: true });
  });
  app.use(errorHandler);
  return { app, lines, reached };
};

const FORBIDDEN = { error: { code: 'CSRF_INVALID', message: 'Token CSRF no válido' } };

describe('requireCsrf', () => {
  it.each(['post', 'put', 'patch', 'delete'] as const)(
    '%s con el token de la sesión pasa',
    async (method) => {
      const { app, reached } = setup();
      const response = await request(app)[method]('/x').set('X-CSRF-Token', SESSION_TOKEN);
      expect(response.status).toBe(200);
      expect(reached).toHaveBeenCalledTimes(1);
    },
  );

  it('POST sin la cabecera: 403 CSRF_INVALID y no llega al manejador', async () => {
    const { app, reached } = setup();
    const response = await request(app).post('/x');
    expect(response.status).toBe(403);
    expect(response.body).toEqual(FORBIDDEN);
    expect(reached).not.toHaveBeenCalled();
  });

  it.each([
    ['vacío', ''],
    ['incorrecto', generateCsrfToken()],
    [
      'con un carácter distinto',
      `${SESSION_TOKEN.slice(0, -1)}${SESSION_TOKEN.endsWith('A') ? 'B' : 'A'}`,
    ],
    ['con un prefijo del correcto', SESSION_TOKEN.slice(0, 20)],
    ['con el correcto más texto', `${SESSION_TOKEN}x`],
    ['con el correcto entre espacios', ` ${SESSION_TOKEN} `],
    ['en mayúsculas', SESSION_TOKEN.toUpperCase()],
  ])('POST con token %s: 403', async (_name, token) => {
    const { app, reached } = setup();
    const response = await request(app).post('/x').set('X-CSRF-Token', token);
    // Node recorta los espacios del valor de la cabecera: ese caso equivale al token correcto.
    if (token.trim() === SESSION_TOKEN) {
      expect(response.status).toBe(200);
      return;
    }
    expect(response.status).toBe(403);
    expect(response.body).toEqual(FORBIDDEN);
    expect(reached).not.toHaveBeenCalled();
  });

  it('el token de OTRA sesión (CSRF cruzado) se rechaza', async () => {
    const { app } = setup();
    const otherUsersToken = generateCsrfToken();
    const response = await request(app).post('/x').set('X-CSRF-Token', otherUsersToken);
    expect(response.status).toBe(403);
  });

  it('la cabecera repetida (aunque ambas sean el token correcto) se rechaza', async () => {
    const { app, reached } = setup();
    const response = await request(app)
      .post('/x')
      // Node une las cabeceras repetidas con ", ": eso es lo que recibiría el servidor.
      .set('X-CSRF-Token', `${SESSION_TOKEN}, ${SESSION_TOKEN}`);
    expect(response.status).toBe(403);
    expect(reached).not.toHaveBeenCalled();
  });

  it('el nombre de la cabecera no distingue mayúsculas (HTTP), pero el valor sí', async () => {
    const { app } = setup();
    expect((await request(app).post('/x').set('x-csrf-token', SESSION_TOKEN)).status).toBe(200);
    expect((await request(app).post('/x').set('X-Csrf-Token', SESSION_TOKEN)).status).toBe(200);
  });

  it('el token no se acepta por otras vías (cuerpo, consulta, cookie)', async () => {
    const { app } = setup();
    const byBody = await request(app).post('/x').send({ csrfToken: SESSION_TOKEN });
    const byQuery = await request(app).post(`/x?csrfToken=${SESSION_TOKEN}`);
    const byCookie = await request(app).post('/x').set('Cookie', `csrf=${SESSION_TOKEN}`);
    for (const response of [byBody, byQuery, byCookie]) expect(response.status).toBe(403);
  });

  it.each(['get', 'head', 'options'] as const)(
    '%s (método seguro) no exige el token',
    async (method) => {
      const { app, reached } = setup();
      const response = await request(app)[method]('/x');
      expect(response.status).toBe(200);
      expect(reached).toHaveBeenCalledTimes(1);
    },
  );

  it('no refleja en la respuesta el token recibido ni el de la sesión', async () => {
    const { app } = setup();
    const sent = generateCsrfToken();
    const response = await request(app).post('/x').set('X-CSRF-Token', sent);
    const text = JSON.stringify({ body: response.body, headers: response.headers });
    expect(text).not.toContain(sent);
    expect(text).not.toContain(SESSION_TOKEN);
  });

  it('registra csrf_rejected con IP y usuario, sin ningún token', async () => {
    const { app, lines } = setup();
    const sent = generateCsrfToken();
    await request(app).post('/x?x=secreto').set('X-CSRF-Token', sent);

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? '');
    expect(entry).toMatchObject({
      event: 'csrf_rejected',
      level: 'warn',
      method: 'POST',
      path: '/x',
      status: 403,
      userId: USER_ID,
    });
    expect(entry.ip).toMatch(/127\.0\.0\.1$/);
    for (const secret of [sent, SESSION_TOKEN, 'secreto', 'ana@example.com']) {
      expect(lines[0]).not.toContain(secret);
    }
  });

  it('sin requireAuth antes es un error de programación: 500, nunca un acceso permitido', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, reached } = setup({ withAuth: false });
    const response = await request(app).post('/x').set('X-CSRF-Token', SESSION_TOKEN);
    expect(response.status).toBe(500);
    expect(reached).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
