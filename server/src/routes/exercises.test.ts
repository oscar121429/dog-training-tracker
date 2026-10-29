import {
  exerciseListResponseSchema,
  exerciseResponseSchema,
  type Exercise,
} from '@dog-training/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { generateCsrfToken, generateSessionId } from '../auth/sessionTokens.js';
import { ExerciseInUseError, type ExerciseRepository } from '../exercises/exerciseRepository.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';

const USER = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'ana@example.com' };
const EXERCISE_ID = '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10';
const COOKIE = 'dogapp_sid';
const SESSION_ID = generateSessionId();
const CSRF = generateCsrfToken();
const cookie = `${COOKIE}=${SESSION_ID}`;

const EXERCISE: Exercise = {
  id: EXERCISE_ID,
  scope: 'custom',
  name: 'Tumbado',
  category: 'obediencia',
  description: null,
  levels: [
    {
      id: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
      difficulty: 'facil',
      instructions: 'Premia cada vez que se tumbe.',
      successCriteria: 'Se tumba en 4 de 5 intentos.',
    },
  ],
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
};

const BODY = {
  name: ' Tumbado ',
  category: 'obediencia',
  levels: [
    {
      difficulty: 'facil',
      instructions: 'Premia cada vez que se tumbe.',
      successCriteria: 'Se tumba en 4 de 5 intentos.',
    },
  ],
};

const setup = () => {
  const lines: string[] = [];
  const securityLogger = createSecurityLogger({
    info: (line) => lines.push(line),
    warn: (line) => lines.push(line),
  });
  const authService = {
    register: vi.fn<AuthService['register']>(),
    login: vi.fn<AuthService['login']>(),
    logout: vi.fn<AuthService['logout']>(),
    resolveSession: vi.fn<AuthService['resolveSession']>().mockResolvedValue({
      user: USER,
      csrfToken: CSRF,
      expiresAt: new Date(Date.now() + 3600_000),
    }),
  };
  const exerciseRepository = {
    list: vi.fn<ExerciseRepository['list']>().mockResolvedValue([EXERCISE]),
    get: vi.fn<ExerciseRepository['get']>().mockResolvedValue(EXERCISE),
    create: vi
      .fn<ExerciseRepository['create']>()
      .mockResolvedValue({ created: true, exercise: EXERCISE }),
    update: vi.fn<ExerciseRepository['update']>().mockResolvedValue(EXERCISE),
    delete: vi.fn<ExerciseRepository['delete']>().mockResolvedValue(true),
  };
  const app = createApp(
    testAppDeps({
      checkDatabase: async () => true,
      authService,
      exerciseRepository,
      securityLogger,
    }),
  );
  return { app, exerciseRepository, lines };
};

type App = ReturnType<typeof createApp>;
const authedGet = (app: App, path: string) => request(app).get(path).set('Cookie', cookie);
const authedSend = (app: App, method: 'post' | 'put' | 'delete', path: string, body?: unknown) => {
  const req = request(app)
    [method](path)
    .set('Cookie', cookie)
    .set('Origin', TEST_APP_ORIGIN)
    .set('X-CSRF-Token', CSRF);
  return body === undefined
    ? req
    : req.set('Content-Type', 'application/json').send(JSON.stringify(body));
};

afterEach(() => vi.restoreAllMocks());

describe('/api/exercises: autenticación y CSRF', () => {
  it.each([
    ['get', '/api/exercises'],
    ['post', '/api/exercises'],
    ['get', `/api/exercises/${EXERCISE_ID}`],
    ['put', `/api/exercises/${EXERCISE_ID}`],
    ['delete', `/api/exercises/${EXERCISE_ID}`],
  ] as const)('%s %s sin sesión responde 401 y no toca el repositorio', async (method, path) => {
    const { app, exerciseRepository } = setup();
    const response = await request(app)[method](path).set('Origin', TEST_APP_ORIGIN);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    for (const fn of Object.values(exerciseRepository)) expect(fn).not.toHaveBeenCalled();
  });

  it.each([
    ['post', '/api/exercises'],
    ['put', `/api/exercises/${EXERCISE_ID}`],
    ['delete', `/api/exercises/${EXERCISE_ID}`],
  ] as const)('%s %s sin token CSRF o con uno incorrecto responde 403', async (method, path) => {
    const { app, exerciseRepository } = setup();
    const base = () =>
      request(app)
        [method](path)
        .set('Cookie', cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('Content-Type', 'application/json');
    expect((await base().send(JSON.stringify(BODY))).status).toBe(403);
    expect((await base().set('X-CSRF-Token', 'incorrecto').send(JSON.stringify(BODY))).status).toBe(
      403,
    );
    expect(exerciseRepository.create).not.toHaveBeenCalled();
    expect(exerciseRepository.update).not.toHaveBeenCalled();
    expect(exerciseRepository.delete).not.toHaveBeenCalled();
  });

  it('rechaza un Origin ajeno al modificar', async () => {
    const { app, exerciseRepository } = setup();
    const response = await request(app)
      .post('/api/exercises')
      .set('Cookie', cookie)
      .set('Origin', 'https://malo.example')
      .set('X-CSRF-Token', CSRF)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(BODY));
    expect(response.status).toBe(403);
    expect(exerciseRepository.create).not.toHaveBeenCalled();
  });

  it('las respuestas no se guardan en cachés', async () => {
    const { app } = setup();
    expect((await authedGet(app, '/api/exercises')).headers['cache-control']).toMatch(/no-store/);
  });
});

describe('/api/exercises: lectura', () => {
  it('GET lista el catálogo para el usuario de la sesión', async () => {
    const { app, exerciseRepository } = setup();
    const response = await authedGet(app, '/api/exercises');
    expect(response.status).toBe(200);
    expect(exerciseListResponseSchema.parse(response.body).exercises).toEqual([EXERCISE]);
    expect(exerciseRepository.list).toHaveBeenCalledWith(USER.id);
  });

  it('GET /:id devuelve el ejercicio consultando con el usuario de la sesión', async () => {
    const { app, exerciseRepository } = setup();
    const response = await authedGet(app, `/api/exercises/${EXERCISE_ID}`);
    expect(response.status).toBe(200);
    expect(exerciseResponseSchema.parse(response.body).exercise.id).toBe(EXERCISE_ID);
    expect(exerciseRepository.get).toHaveBeenCalledWith(USER.id, EXERCISE_ID);
  });

  it('un ejercicio inexistente o ajeno responde 404', async () => {
    const { app, exerciseRepository } = setup();
    exerciseRepository.get.mockResolvedValue(null);
    const response = await authedGet(app, `/api/exercises/${EXERCISE_ID}`);
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('un identificador que no es UUID responde 404 sin consultar la base', async () => {
    const { app, exerciseRepository } = setup();
    expect((await authedGet(app, '/api/exercises/no-es-uuid')).status).toBe(404);
    expect((await authedSend(app, 'put', '/api/exercises/1', BODY)).status).toBe(404);
    expect((await authedSend(app, 'delete', '/api/exercises/x%27%3B%20DROP%20TABLE')).status).toBe(
      404,
    );
    expect(exerciseRepository.get).not.toHaveBeenCalled();
    expect(exerciseRepository.update).not.toHaveBeenCalled();
    expect(exerciseRepository.delete).not.toHaveBeenCalled();
  });
});

describe('/api/exercises: escritura', () => {
  it('POST crea con el propietario de la sesión y datos normalizados', async () => {
    const { app, exerciseRepository } = setup();
    const response = await authedSend(app, 'post', '/api/exercises', BODY);
    expect(response.status).toBe(201);
    expect(exerciseResponseSchema.parse(response.body).exercise).toEqual(EXERCISE);
    expect(exerciseRepository.create).toHaveBeenCalledWith(USER.id, {
      name: 'Tumbado',
      category: 'obediencia',
      description: null,
      levels: BODY.levels,
    });
  });

  it.each([
    ['userId', { userId: 'otro' }],
    ['scope', { scope: 'global' }],
    ['slug', { slug: 'sentado' }],
  ])(
    'POST rechaza el campo %s (no se puede crear un predefinido ni a nombre de otro)',
    async (_n, extra) => {
      const { app, exerciseRepository } = setup();
      const response = await authedSend(app, 'post', '/api/exercises', { ...BODY, ...extra });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(exerciseRepository.create).not.toHaveBeenCalled();
    },
  );

  it('POST con datos inválidos responde 400 con detalles por campo y sin reflejar valores', async () => {
    const { app, exerciseRepository, lines } = setup();
    const response = await authedSend(app, 'post', '/api/exercises', {
      name: '',
      category: 'valor-secreto-xyz',
      levels: [{ difficulty: 'facil', instructions: '', successCriteria: '' }],
    });
    expect(response.status).toBe(400);
    const paths = (response.body.error.details as { path: string }[]).map((d) => d.path).sort();
    expect(paths).toEqual([
      'category',
      'levels.0.instructions',
      'levels.0.successCriteria',
      'name',
    ]);
    expect(JSON.stringify(response.body)).not.toContain('valor-secreto-xyz');
    expect(lines.join('')).not.toContain('valor-secreto-xyz');
    expect(exerciseRepository.create).not.toHaveBeenCalled();
  });

  it('POST exige Content-Type JSON', async () => {
    const { app, exerciseRepository } = setup();
    const response = await request(app)
      .post('/api/exercises')
      .set('Cookie', cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', CSRF)
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify(BODY));
    expect(response.status).toBe(415);
    expect(exerciseRepository.create).not.toHaveBeenCalled();
  });

  it('POST responde 409 al alcanzar el límite de ejercicios personalizados', async () => {
    const { app, exerciseRepository } = setup();
    exerciseRepository.create.mockResolvedValue({ created: false, reason: 'limit' });
    const response = await authedSend(app, 'post', '/api/exercises', BODY);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('EXERCISE_LIMIT_REACHED');
  });

  it('PUT actualiza con el propietario de la sesión', async () => {
    const { app, exerciseRepository } = setup();
    const response = await authedSend(app, 'put', `/api/exercises/${EXERCISE_ID}`, BODY);
    expect(response.status).toBe(200);
    expect(exerciseRepository.update).toHaveBeenCalledWith(
      USER.id,
      EXERCISE_ID,
      expect.objectContaining({ name: 'Tumbado' }),
    );
  });

  it('PUT y DELETE sobre un ejercicio ajeno o predefinido responden 404', async () => {
    const { app, exerciseRepository } = setup();
    exerciseRepository.update.mockResolvedValue(null);
    exerciseRepository.delete.mockResolvedValue(false);
    expect((await authedSend(app, 'put', `/api/exercises/${EXERCISE_ID}`, BODY)).status).toBe(404);
    const del = await authedSend(app, 'delete', `/api/exercises/${EXERCISE_ID}`);
    expect(del.status).toBe(404);
    expect(del.body.error.code).toBe('NOT_FOUND');
  });

  it('DELETE de un ejercicio con sesiones responde 409 EXERCISE_IN_USE sin detalles internos', async () => {
    const { app, exerciseRepository } = setup();
    exerciseRepository.delete.mockRejectedValue(new ExerciseInUseError('delete'));
    const response = await authedSend(app, 'delete', `/api/exercises/${EXERCISE_ID}`);
    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: {
        code: 'EXERCISE_IN_USE',
        message: expect.stringContaining('No se puede eliminar el ejercicio'),
      },
    });
  });

  it('PUT que quita un nivel con sesiones responde 409 EXERCISE_IN_USE', async () => {
    const { app, exerciseRepository } = setup();
    exerciseRepository.update.mockRejectedValue(new ExerciseInUseError('remove_level'));
    const response = await authedSend(app, 'put', `/api/exercises/${EXERCISE_ID}`, BODY);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('EXERCISE_IN_USE');
    expect(response.body.error.message).toMatch(/quitar un nivel/);
  });

  it('DELETE responde 204 sin cuerpo y elimina con el usuario de la sesión', async () => {
    const { app, exerciseRepository } = setup();
    const response = await authedSend(app, 'delete', `/api/exercises/${EXERCISE_ID}`);
    expect(response.status).toBe(204);
    expect(response.text).toBe('');
    expect(exerciseRepository.delete).toHaveBeenCalledWith(USER.id, EXERCISE_ID);
  });

  it('un fallo del repositorio responde 500 genérico sin detalles internos', async () => {
    const { app, exerciseRepository } = setup();
    exerciseRepository.list.mockRejectedValue(new Error('conexión secreta rota en db.interna'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await authedGet(app, '/api/exercises');
    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain('secreta');
    expect(consoleSpy).toHaveBeenCalled();
  });
});
