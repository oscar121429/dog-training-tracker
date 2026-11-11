import {
  addDaysToCalendarDate,
  trainingDateRange,
  trainingLogListResponseSchema,
  trainingLogResponseSchema,
  type TrainingLog,
} from '@dog-training/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { generateCsrfToken, generateSessionId } from '../auth/sessionTokens.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';
import {
  decodeTrainingLogCursor,
  encodeTrainingLogCursor,
} from '../trainingLogs/trainingLogCursor.js';
import type { TrainingLogRepository } from '../trainingLogs/trainingLogRepository.js';

const USER = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'ana@example.com' };
const LOG_ID = '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10';
const PET_ID = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const LEVEL_ID = '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const EXERCISE_ID = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const COOKIE = 'dogapp_sid';
const SESSION_ID = generateSessionId();
const CSRF = generateCsrfToken();
const cookie = `${COOKIE}=${SESSION_ID}`;

const { min: MIN_DATE, max: TODAY } = trainingDateRange();

const LOG: TrainingLog = {
  id: LOG_ID,
  petId: PET_ID,
  petName: 'Luna',
  exerciseId: EXERCISE_ID,
  exerciseName: 'Sentado',
  levelId: LEVEL_ID,
  difficulty: 'facil',
  shift: null,
  trainedOn: TODAY,
  score: 0,
  notes: null,
  createdAt: '2026-10-29T10:00:00.000Z',
  updatedAt: '2026-10-29T10:00:00.000Z',
};

const BODY = { petId: PET_ID, levelId: LEVEL_ID, trainedOn: TODAY, score: 3, notes: ' Bien ' };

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
  const trainingLogRepository = {
    list: vi
      .fn<TrainingLogRepository['list']>()
      .mockResolvedValue({ logs: [LOG], nextCursor: null }),
    get: vi.fn<TrainingLogRepository['get']>().mockResolvedValue(LOG),
    create: vi.fn<TrainingLogRepository['create']>().mockResolvedValue(LOG),
    update: vi.fn<TrainingLogRepository['update']>().mockResolvedValue(LOG),
    findLevelExerciseId: vi
      .fn<TrainingLogRepository['findLevelExerciseId']>()
      .mockResolvedValue(EXERCISE_ID),
    delete: vi.fn<TrainingLogRepository['delete']>().mockResolvedValue(true),
    getStats: vi.fn<TrainingLogRepository['getStats']>(),
  };
  const app = createApp(
    testAppDeps({
      checkDatabase: async () => true,
      authService,
      trainingLogRepository,
      securityLogger,
    }),
  );
  return { app, trainingLogRepository, lines };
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

describe('/api/training-logs: autenticación, CSRF y Origin', () => {
  it.each([
    ['get', '/api/training-logs'],
    ['post', '/api/training-logs'],
    ['get', `/api/training-logs/${LOG_ID}`],
    ['put', `/api/training-logs/${LOG_ID}`],
    ['delete', `/api/training-logs/${LOG_ID}`],
  ] as const)('%s %s sin sesión responde 401 y no toca el repositorio', async (method, path) => {
    const { app, trainingLogRepository } = setup();
    const response = await request(app)[method](path).set('Origin', TEST_APP_ORIGIN);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    for (const fn of Object.values(trainingLogRepository)) expect(fn).not.toHaveBeenCalled();
  });

  it.each([
    ['post', '/api/training-logs'],
    ['put', `/api/training-logs/${LOG_ID}`],
    ['delete', `/api/training-logs/${LOG_ID}`],
  ] as const)('%s %s sin token CSRF o con uno incorrecto responde 403', async (method, path) => {
    const { app, trainingLogRepository } = setup();
    const base = () =>
      request(app)
        [method](path)
        .set('Cookie', cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('Content-Type', 'application/json');
    const body = JSON.stringify(BODY);
    expect((await base().send(body)).status).toBe(403);
    const wrong = await base().set('X-CSRF-Token', 'incorrecto').send(body);
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe('CSRF_INVALID');
    expect(trainingLogRepository.create).not.toHaveBeenCalled();
    expect(trainingLogRepository.update).not.toHaveBeenCalled();
    expect(trainingLogRepository.delete).not.toHaveBeenCalled();
  });

  it.each(['post', 'put', 'delete'] as const)(
    '%s rechaza un Origin ajeno o ausente con 403 ORIGIN_NOT_ALLOWED',
    async (method) => {
      const { app, trainingLogRepository } = setup();
      const path = method === 'post' ? '/api/training-logs' : `/api/training-logs/${LOG_ID}`;
      const withOrigin = (origin?: string) => {
        const req = request(app)
          [method](path)
          .set('Cookie', cookie)
          .set('X-CSRF-Token', CSRF)
          .set('Content-Type', 'application/json');
        return (origin === undefined ? req : req.set('Origin', origin)).send(JSON.stringify(BODY));
      };
      for (const origin of ['https://malo.example', 'null', undefined]) {
        const response = await withOrigin(origin);
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
      }
      for (const fn of Object.values(trainingLogRepository)) expect(fn).not.toHaveBeenCalled();
    },
  );

  it('las respuestas no se guardan en cachés', async () => {
    const { app } = setup();
    const response = await authedGet(app, '/api/training-logs');
    expect(response.headers['cache-control']).toMatch(/no-store/);
  });

  it('exige Content-Type JSON al crear', async () => {
    const { app, trainingLogRepository } = setup();
    const response = await request(app)
      .post('/api/training-logs')
      .set('Cookie', cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', CSRF)
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify(BODY));
    expect(response.status).toBe(415);
    expect(trainingLogRepository.create).not.toHaveBeenCalled();
  });
});

describe('POST /api/training-logs', () => {
  it('crea con el usuario de la sesión y datos normalizados, y no expone al propietario', async () => {
    const { app, trainingLogRepository } = setup();
    const response = await authedSend(app, 'post', '/api/training-logs', BODY);
    expect(response.status).toBe(201);
    expect(trainingLogResponseSchema.parse(response.body).trainingLog).toEqual(LOG);
    expect(trainingLogRepository.create).toHaveBeenCalledWith(USER.id, {
      petId: PET_ID,
      levelId: LEVEL_ID,
      trainedOn: TODAY,
      score: 3,
      notes: 'Bien',
    });
    expect(JSON.stringify(response.body)).not.toContain(USER.id);
  });

  it('acepta la puntuación 0, las observaciones vacías y los dos extremos del intervalo', async () => {
    const { app, trainingLogRepository } = setup();
    for (const trainedOn of [TODAY, MIN_DATE]) {
      const response = await authedSend(app, 'post', '/api/training-logs', {
        ...BODY,
        trainedOn,
        score: 0,
        notes: '',
      });
      expect(response.status).toBe(201);
    }
    expect(trainingLogRepository.create).toHaveBeenLastCalledWith(
      USER.id,
      expect.objectContaining({ trainedOn: MIN_DATE, score: 0, notes: null }),
    );
  });

  it('permite sesiones repetidas de la misma mascota, nivel y fecha', async () => {
    const { app, trainingLogRepository } = setup();
    expect((await authedSend(app, 'post', '/api/training-logs', BODY)).status).toBe(201);
    expect((await authedSend(app, 'post', '/api/training-logs', BODY)).status).toBe(201);
    expect(trainingLogRepository.create).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['userId', { userId: USER.id }],
    ['exerciseId', { exerciseId: EXERCISE_ID }],
    ['shift', { shift: 'tarde' }],
  ])(
    'rechaza el campo %s en el cuerpo (la identidad y el ejercicio se derivan en el servidor)',
    async (_name, extra) => {
      const { app, trainingLogRepository } = setup();
      const response = await authedSend(app, 'post', '/api/training-logs', { ...BODY, ...extra });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(trainingLogRepository.create).not.toHaveBeenCalled();
    },
  );

  it('con datos inválidos responde 400 con detalles por campo y sin reflejar valores', async () => {
    const { app, trainingLogRepository, lines } = setup();
    const response = await authedSend(app, 'post', '/api/training-logs', {
      petId: 'valor-secreto-xyz',
      levelId: 'no-uuid',
      trainedOn: addDaysToCalendarDate(TODAY, 1),
      score: 5,
      notes: 'a'.repeat(1001),
    });
    expect(response.status).toBe(400);
    const paths = (response.body.error.details as { path: string }[]).map((d) => d.path).sort();
    expect(paths).toEqual(['levelId', 'notes', 'petId', 'score', 'trainedOn']);
    expect(JSON.stringify(response.body)).not.toContain('valor-secreto-xyz');
    expect(lines.join('')).not.toContain('valor-secreto-xyz');
    expect(trainingLogRepository.create).not.toHaveBeenCalled();
  });

  it.each([
    ['fecha futura', { trainedOn: addDaysToCalendarDate(TODAY, 1) }],
    ['fecha anterior al límite', { trainedOn: addDaysToCalendarDate(MIN_DATE, -1) }],
    ['fecha inexistente', { trainedOn: '2026-02-30' }],
    ['formato incorrecto', { trainedOn: '29/10/2026' }],
    ['puntuación negativa', { score: -1 }],
    ['puntuación mayor que 4', { score: 5 }],
    ['puntuación decimal', { score: 2.5 }],
    ['puntuación como texto', { score: '3' }],
    ['sin puntuación (no se asume 0)', { score: undefined }],
  ])('rechaza %s', async (_name, override) => {
    const { app, trainingLogRepository } = setup();
    const response = await authedSend(app, 'post', '/api/training-logs', { ...BODY, ...override });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(trainingLogRepository.create).not.toHaveBeenCalled();
  });

  it('una mascota o nivel ajenos o inexistentes responden 404 (el repositorio devuelve null)', async () => {
    const { app, trainingLogRepository } = setup();
    trainingLogRepository.create.mockResolvedValue(null);
    const response = await authedSend(app, 'post', '/api/training-logs', BODY);
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.error.message).toBe('Mascota o nivel no encontrado');
  });
});

describe('GET /api/training-logs', () => {
  it('lista las sesiones del usuario de la sesión con el límite por defecto', async () => {
    const { app, trainingLogRepository } = setup();
    const response = await authedGet(app, '/api/training-logs');
    expect(response.status).toBe(200);
    expect(trainingLogListResponseSchema.parse(response.body)).toEqual({
      trainingLogs: [LOG],
      nextCursor: null,
    });
    expect(trainingLogRepository.list).toHaveBeenCalledWith(USER.id, { limit: 20 });
  });

  it('pasa los filtros al repositorio y devuelve el cursor siguiente codificado', async () => {
    const { app, trainingLogRepository } = setup();
    const next = { trainedOn: TODAY, createdAt: '2026-10-29T10:00:00.000001Z', id: LOG_ID };
    trainingLogRepository.list.mockResolvedValue({ logs: [LOG], nextCursor: next });
    const response = await authedGet(
      app,
      `/api/training-logs?petId=${PET_ID}&exerciseId=${EXERCISE_ID}&from=2026-01-01&to=${TODAY}&limit=5`,
    );
    expect(response.status).toBe(200);
    expect(trainingLogRepository.list).toHaveBeenCalledWith(USER.id, {
      petId: PET_ID,
      exerciseId: EXERCISE_ID,
      from: '2026-01-01',
      to: TODAY,
      limit: 5,
    });
    expect(decodeTrainingLogCursor(response.body.nextCursor)).toEqual(next);
  });

  it.each(['casa', 'manana', 'tarde', 'noche'] as const)(
    'filtra por el turno %s y lo pasa al repositorio',
    async (shift) => {
      const { app, trainingLogRepository } = setup();
      const response = await authedGet(app, `/api/training-logs?shift=${shift}&petId=${PET_ID}`);
      expect(response.status).toBe(200);
      expect(trainingLogRepository.list).toHaveBeenCalledWith(USER.id, {
        petId: PET_ID,
        shift,
        limit: 20,
      });
    },
  );

  it('sin filtro de turno lista también los registros sin turno y devuelve el turno de cada uno', async () => {
    const { app, trainingLogRepository } = setup();
    const shifted = { ...LOG, id: '9c1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b02', shift: 'tarde' as const };
    trainingLogRepository.list.mockResolvedValue({ logs: [LOG, shifted], nextCursor: null });
    const response = await authedGet(app, '/api/training-logs');
    expect(response.status).toBe(200);
    const parsed = trainingLogListResponseSchema.parse(response.body);
    expect(parsed.trainingLogs.map((log) => log.shift)).toEqual([null, 'tarde']);
    // Sin turno en la consulta: el repositorio no recibe ningún filtro de turno.
    expect(trainingLogRepository.list).toHaveBeenCalledWith(USER.id, { limit: 20 });
  });

  it('decodifica el cursor recibido antes de llamar al repositorio', async () => {
    const { app, trainingLogRepository } = setup();
    const cursor = { trainedOn: TODAY, createdAt: '2026-10-29T10:00:00.000001Z', id: LOG_ID };
    const response = await authedGet(
      app,
      `/api/training-logs?cursor=${encodeTrainingLogCursor(cursor)}`,
    );
    expect(response.status).toBe(200);
    expect(trainingLogRepository.list).toHaveBeenCalledWith(USER.id, { limit: 20, cursor });
  });

  it.each([
    ['petId', '?petId=no-uuid'],
    ['exerciseId', '?exerciseId=1%27%20OR%20%271%27%3D%271'],
    ['shift', '?shift=madrugada'],
    ['shift', '?shift=casa&shift=tarde'],
    ['shift', '?shift=null'],
    ['from', '?from=2026-02-30'],
    ['to', '?to=ayer'],
    ['from', `?from=${TODAY}&to=${MIN_DATE}`],
    ['limit', '?limit=0'],
    ['limit', '?limit=51'],
    ['limit', '?limit=abc'],
    ['limit', '?limit=1&limit=2'],
    ['cursor', '?cursor=manipulado'],
    ['cursor', `?cursor=${Buffer.from('{"d":"x"}').toString('base64url')}`],
    ['', '?otro=1'],
  ])('rechaza el parámetro inválido %s (%s) con 400', async (_name, query) => {
    const { app, trainingLogRepository, lines } = setup();
    const response = await authedGet(app, `/api/training-logs${query}`);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(trainingLogRepository.list).not.toHaveBeenCalled();
    expect(lines.join('')).toContain('validation_failed');
  });

  it('un filtro por una mascota o ejercicio no accesibles responde 404', async () => {
    const { app, trainingLogRepository } = setup();
    trainingLogRepository.list.mockResolvedValue(null);
    const response = await authedGet(app, `/api/training-logs?petId=${PET_ID}`);
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('admite fechas de historial anteriores al intervalo en que se pueden registrar sesiones', async () => {
    const { app } = setup();
    expect((await authedGet(app, '/api/training-logs?from=2020-01-01&to=2020-12-31')).status).toBe(
      200,
    );
  });
});

describe('GET, PUT y DELETE /api/training-logs/:id', () => {
  it('GET devuelve la sesión consultando con el usuario de la sesión', async () => {
    const { app, trainingLogRepository } = setup();
    const response = await authedGet(app, `/api/training-logs/${LOG_ID}`);
    expect(response.status).toBe(200);
    expect(trainingLogResponseSchema.parse(response.body).trainingLog.id).toBe(LOG_ID);
    expect(trainingLogRepository.get).toHaveBeenCalledWith(USER.id, LOG_ID);
  });

  it('PUT edita una sesión reciente con el usuario de la sesión y el intervalo permitido', async () => {
    const { app, trainingLogRepository } = setup();
    const response = await authedSend(app, 'put', `/api/training-logs/${LOG_ID}`, {
      ...BODY,
      score: 4,
    });
    expect(response.status).toBe(200);
    expect(trainingLogRepository.get).toHaveBeenCalledWith(USER.id, LOG_ID);
    expect(trainingLogRepository.update).toHaveBeenCalledWith(
      USER.id,
      LOG_ID,
      { petId: PET_ID, levelId: LEVEL_ID, trainedOn: TODAY, score: 4, notes: 'Bien' },
      { min: MIN_DATE, max: TODAY },
    );
  });

  it('PUT cambia la fecha de una sesión reciente a otra dentro del intervalo', async () => {
    const { app, trainingLogRepository } = setup();
    const response = await authedSend(app, 'put', `/api/training-logs/${LOG_ID}`, {
      ...BODY,
      trainedOn: MIN_DATE,
    });
    expect(response.status).toBe(200);
    expect(trainingLogRepository.update).toHaveBeenCalledWith(
      USER.id,
      LOG_ID,
      expect.objectContaining({ trainedOn: MIN_DATE }),
      expect.anything(),
    );
  });

  it.each([
    [
      'fecha futura',
      { trainedOn: addDaysToCalendarDate(TODAY, 1) },
      'La fecha no puede ser futura',
    ],
    [
      'fecha anterior al límite',
      { trainedOn: addDaysToCalendarDate(MIN_DATE, -1) },
      'La fecha no puede ser anterior a 30 días',
    ],
  ])('PUT de una sesión reciente rechaza una %s', async (_name, override, message) => {
    const { app, trainingLogRepository } = setup();
    const response = await authedSend(app, 'put', `/api/training-logs/${LOG_ID}`, {
      ...BODY,
      ...override,
    });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [{ path: 'trainedOn', message }],
    });
    expect(trainingLogRepository.update).not.toHaveBeenCalled();
  });

  describe('PUT de una sesión de más de 30 días', () => {
    const OLD_DATE = addDaysToCalendarDate(TODAY, -100);
    const OLD_LOG: TrainingLog = { ...LOG, trainedOn: OLD_DATE };
    const putOld = (app: App, overrides: Record<string, unknown>) =>
      authedSend(app, 'put', `/api/training-logs/${LOG_ID}`, {
        ...BODY,
        trainedOn: OLD_DATE,
        ...overrides,
      });

    it('permite editar puntuación y observaciones sin cambiar la fecha', async () => {
      const { app, trainingLogRepository } = setup();
      trainingLogRepository.get.mockResolvedValue(OLD_LOG);
      const response = await putOld(app, { score: 1, notes: 'Corregida' });
      expect(response.status).toBe(200);
      expect(trainingLogRepository.update).toHaveBeenCalledWith(
        USER.id,
        LOG_ID,
        expect.objectContaining({ trainedOn: OLD_DATE, score: 1, notes: 'Corregida' }),
        { min: MIN_DATE, max: TODAY },
      );
    });

    it('rechaza moverla a otra fecha antigua', async () => {
      const { app, trainingLogRepository } = setup();
      trainingLogRepository.get.mockResolvedValue(OLD_LOG);
      const response = await putOld(app, { trainedOn: addDaysToCalendarDate(OLD_DATE, 1) });
      expect(response.status).toBe(400);
      expect(response.body.error.details).toEqual([
        { path: 'trainedOn', message: 'La fecha no puede ser anterior a 30 días' },
      ]);
      expect(trainingLogRepository.update).not.toHaveBeenCalled();
    });

    it('rechaza ponerle una fecha futura', async () => {
      const { app, trainingLogRepository } = setup();
      trainingLogRepository.get.mockResolvedValue(OLD_LOG);
      const response = await putOld(app, { trainedOn: addDaysToCalendarDate(TODAY, 1) });
      expect(response.status).toBe(400);
      expect(response.body.error.details[0].message).toBe('La fecha no puede ser futura');
      expect(trainingLogRepository.update).not.toHaveBeenCalled();
    });

    it('permite moverla a una fecha dentro del intervalo', async () => {
      const { app, trainingLogRepository } = setup();
      trainingLogRepository.get.mockResolvedValue(OLD_LOG);
      expect((await putOld(app, { trainedOn: TODAY })).status).toBe(200);
      expect(trainingLogRepository.update).toHaveBeenCalledTimes(1);
    });

    it('la fecha guardada se lee del servidor: no basta con enviar una fecha cualquiera', async () => {
      // El cliente dice que la fecha «no cambia» (OLD_DATE) pero la guardada es otra antigua: es un
      // cambio de fecha y se rechaza.
      const { app, trainingLogRepository } = setup();
      trainingLogRepository.get.mockResolvedValue({
        ...LOG,
        trainedOn: addDaysToCalendarDate(OLD_DATE, -5),
      });
      expect((await putOld(app, {})).status).toBe(400);
      expect(trainingLogRepository.update).not.toHaveBeenCalled();
    });
  });

  describe('PUT de un registro CON turno: solo nivel, puntuación y observaciones', () => {
    const OTHER_PET_ID = '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22';
    const OTHER_LEVEL_ID = '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b12';
    const SHIFTED: TrainingLog = { ...LOG, shift: 'tarde' };
    const putShifted = (app: App, overrides: Record<string, unknown> = {}) =>
      authedSend(app, 'put', `/api/training-logs/${LOG_ID}`, { ...BODY, ...overrides });
    const setupShifted = (stored: TrainingLog = SHIFTED) => {
      const context = setup();
      context.trainingLogRepository.get.mockResolvedValue(stored);
      return context;
    };

    it('permite cambiar puntuación y observaciones', async () => {
      const { app, trainingLogRepository } = setupShifted();
      const response = await putShifted(app, { score: 1, notes: 'Otra' });
      expect(response.status).toBe(200);
      expect(trainingLogRepository.findLevelExerciseId).not.toHaveBeenCalled();
      expect(trainingLogRepository.update).toHaveBeenCalledWith(
        USER.id,
        LOG_ID,
        expect.objectContaining({ score: 1, notes: 'Otra', petId: PET_ID, trainedOn: TODAY }),
        { min: MIN_DATE, max: TODAY },
      );
    });

    it('permite cambiar el nivel a otro del mismo ejercicio', async () => {
      const { app, trainingLogRepository } = setupShifted();
      const response = await putShifted(app, { levelId: OTHER_LEVEL_ID });
      expect(response.status).toBe(200);
      expect(trainingLogRepository.findLevelExerciseId).toHaveBeenCalledWith(
        USER.id,
        OTHER_LEVEL_ID,
      );
      expect(trainingLogRepository.update).toHaveBeenCalledTimes(1);
    });

    it('rechaza cambiar el nivel a uno de otro ejercicio (400 en levelId)', async () => {
      const { app, trainingLogRepository } = setupShifted();
      trainingLogRepository.findLevelExerciseId.mockResolvedValue(
        '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b99',
      );
      const response = await putShifted(app, { levelId: OTHER_LEVEL_ID });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.details).toEqual([
        { path: 'levelId', message: 'El nivel debe ser del mismo ejercicio del registro' },
      ]);
      expect(trainingLogRepository.update).not.toHaveBeenCalled();
    });

    it('un nivel inexistente o de un ejercicio privado ajeno responde 404', async () => {
      const { app, trainingLogRepository } = setupShifted();
      trainingLogRepository.findLevelExerciseId.mockResolvedValue(null);
      const response = await putShifted(app, { levelId: OTHER_LEVEL_ID });
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
      expect(trainingLogRepository.update).not.toHaveBeenCalled();
    });

    it('rechaza cambiar la mascota (400 en petId)', async () => {
      const { app, trainingLogRepository } = setupShifted();
      const response = await putShifted(app, { petId: OTHER_PET_ID });
      expect(response.status).toBe(400);
      expect(response.body.error.details).toEqual([
        { path: 'petId', message: 'No se puede cambiar la mascota de un registro con turno' },
      ]);
      expect(trainingLogRepository.update).not.toHaveBeenCalled();
    });

    it.each([
      ['otra fecha reciente dentro del intervalo', MIN_DATE],
      ['una fecha futura', addDaysToCalendarDate(TODAY, 1)],
      ['una fecha anterior al límite', addDaysToCalendarDate(MIN_DATE, -1)],
    ])('rechaza cambiar la fecha a %s (400 en trainedOn)', async (_name, trainedOn) => {
      const { app, trainingLogRepository } = setupShifted();
      const response = await putShifted(app, { trainedOn });
      expect(response.status).toBe(400);
      expect(response.body.error.details).toEqual([
        { path: 'trainedOn', message: 'No se puede cambiar la fecha de un registro con turno' },
      ]);
      expect(trainingLogRepository.update).not.toHaveBeenCalled();
    });

    it('informa de todos los cambios no permitidos a la vez', async () => {
      const { app, trainingLogRepository } = setupShifted();
      trainingLogRepository.findLevelExerciseId.mockResolvedValue(
        '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b99',
      );
      const response = await putShifted(app, {
        petId: OTHER_PET_ID,
        trainedOn: MIN_DATE,
        levelId: OTHER_LEVEL_ID,
      });
      expect(response.status).toBe(400);
      expect(
        (response.body.error.details as { path: string }[]).map((detail) => detail.path),
      ).toEqual(['petId', 'trainedOn', 'levelId']);
      expect(trainingLogRepository.update).not.toHaveBeenCalled();
    });

    it('el turno y el ejercicio no se pueden enviar en el cuerpo', async () => {
      const { app, trainingLogRepository } = setupShifted();
      for (const extra of [{ shift: 'noche' }, { exerciseId: EXERCISE_ID }, { shift: null }]) {
        const response = await putShifted(app, extra);
        expect(response.status).toBe(400);
      }
      expect(trainingLogRepository.get).not.toHaveBeenCalled();
      expect(trainingLogRepository.update).not.toHaveBeenCalled();
    });

    it('un registro con turno de más de 30 días se puede corregir sin cambiar la fecha', async () => {
      const oldDate = addDaysToCalendarDate(TODAY, -100);
      const { app, trainingLogRepository } = setupShifted({ ...SHIFTED, trainedOn: oldDate });
      const response = await putShifted(app, { trainedOn: oldDate, score: 4 });
      expect(response.status).toBe(200);
      expect(trainingLogRepository.update).toHaveBeenCalledTimes(1);
    });

    it('si la sentencia no casa (p. ej. cambio concurrente), responde 404 sin revelar el motivo', async () => {
      const { app, trainingLogRepository } = setupShifted();
      trainingLogRepository.update.mockResolvedValue(null);
      const response = await putShifted(app, { score: 2 });
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
    });
  });

  describe('PUT de un registro heredado SIN turno: reglas actuales', () => {
    it('puede cambiar mascota, nivel de otro ejercicio y fecha (dentro del intervalo)', async () => {
      const { app, trainingLogRepository } = setup();
      const response = await authedSend(app, 'put', `/api/training-logs/${LOG_ID}`, {
        petId: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22',
        levelId: '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b99',
        trainedOn: MIN_DATE,
        score: 2,
      });
      expect(response.status).toBe(200);
      // No hace falta comprobar el ejercicio del nivel: sin turno puede cambiar de ejercicio.
      expect(trainingLogRepository.findLevelExerciseId).not.toHaveBeenCalled();
      expect(trainingLogRepository.update).toHaveBeenCalledTimes(1);
    });

    it('sigue exigiendo el intervalo si cambia la fecha y la responde como validación', async () => {
      const { app, trainingLogRepository } = setup();
      const response = await authedSend(app, 'put', `/api/training-logs/${LOG_ID}`, {
        ...BODY,
        trainedOn: addDaysToCalendarDate(MIN_DATE, -1),
      });
      expect(response.status).toBe(400);
      expect(response.body.error.details[0]).toMatchObject({ path: 'trainedOn' });
      expect(trainingLogRepository.update).not.toHaveBeenCalled();
    });
  });

  it('PUT sigue validando formato, puntuación, observaciones y campos desconocidos', async () => {
    const { app, trainingLogRepository } = setup();
    for (const override of [
      { trainedOn: '2026-02-30' },
      { trainedOn: '29/10/2026' },
      { score: 7 },
      { score: 2.5 },
      { notes: 'a'.repeat(1001) },
      { userId: USER.id },
    ]) {
      const bad = await authedSend(app, 'put', `/api/training-logs/${LOG_ID}`, {
        ...BODY,
        ...override,
      });
      expect(bad.status).toBe(400);
    }
    expect(trainingLogRepository.get).not.toHaveBeenCalled();
    expect(trainingLogRepository.update).not.toHaveBeenCalled();
  });

  it('PUT de una sesión que no existe o es ajena responde 404 sin escribir', async () => {
    const { app, trainingLogRepository } = setup();
    trainingLogRepository.get.mockResolvedValue(null);
    const response = await authedSend(app, 'put', `/api/training-logs/${LOG_ID}`, BODY);
    expect(response.status).toBe(404);
    expect(trainingLogRepository.update).not.toHaveBeenCalled();
  });

  it('DELETE responde 204 sin cuerpo y elimina con el usuario de la sesión', async () => {
    const { app, trainingLogRepository } = setup();
    const response = await authedSend(app, 'delete', `/api/training-logs/${LOG_ID}`);
    expect(response.status).toBe(204);
    expect(response.text).toBe('');
    expect(trainingLogRepository.delete).toHaveBeenCalledWith(USER.id, LOG_ID);
  });

  it('una sesión inexistente o ajena responde 404 en GET, PUT y DELETE (mismo cuerpo)', async () => {
    const { app, trainingLogRepository } = setup();
    trainingLogRepository.get.mockResolvedValue(null);
    trainingLogRepository.update.mockResolvedValue(null);
    trainingLogRepository.delete.mockResolvedValue(false);
    const path = `/api/training-logs/${LOG_ID}`;
    const responses = [
      await authedGet(app, path),
      await authedSend(app, 'put', path, BODY),
      await authedSend(app, 'delete', path),
    ];
    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.body).toEqual(responses[0]?.body);
    }
    expect(responses[0]?.body.error.code).toBe('NOT_FOUND');
  });

  it('un identificador que no es UUID responde 404 sin tocar el repositorio', async () => {
    const { app, trainingLogRepository } = setup();
    const path = '/api/training-logs/x%27%3B%20DROP%20TABLE';
    expect((await authedGet(app, path)).status).toBe(404);
    expect((await authedSend(app, 'put', path, BODY)).status).toBe(404);
    expect((await authedSend(app, 'delete', path)).status).toBe(404);
    expect(trainingLogRepository.get).not.toHaveBeenCalled();
    expect(trainingLogRepository.update).not.toHaveBeenCalled();
    expect(trainingLogRepository.delete).not.toHaveBeenCalled();
  });
});

describe('errores inesperados', () => {
  it('un fallo del repositorio responde 500 genérico sin detalles internos', async () => {
    const { app, trainingLogRepository } = setup();
    trainingLogRepository.list.mockRejectedValue(new Error('conexión secreta rota en db.interna'));
    trainingLogRepository.create.mockRejectedValue(
      Object.assign(new Error('violates foreign key constraint training_logs_level_id_fkey'), {
        code: '23503',
      }),
    );
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const list = await authedGet(app, '/api/training-logs');
    expect(list.status).toBe(500);
    expect(list.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
    expect(JSON.stringify(list.body)).not.toContain('secreta');

    const created = await authedSend(app, 'post', '/api/training-logs', BODY);
    expect(created.status).toBe(500);
    expect(JSON.stringify(created.body)).not.toMatch(/constraint|training_logs|23503/);
    expect(consoleSpy).toHaveBeenCalled();
  });

  it('las observaciones no se escriben en los registros de seguridad', async () => {
    const { app, lines } = setup();
    await authedSend(app, 'post', '/api/training-logs', {
      ...BODY,
      score: 99,
      notes: 'observacion-privada-xyz',
    });
    expect(lines.join('')).not.toContain('observacion-privada-xyz');
  });
});
