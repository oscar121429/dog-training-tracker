import { randomUUID } from 'node:crypto';
import { trainingDayScoreResponseSchema, type ShiftTrainingLog } from '@dog-training/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { generateCsrfToken, generateSessionId } from '../auth/sessionTokens.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';
import type {
  DeleteScoreResult,
  PlanRepository,
  ScoreExerciseResult,
} from '../trainingPlan/planRepository.js';

const USER = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'ana@example.com' };
const PET_ID = '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10';
const EXERCISE_ID = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const LEVEL_ID = '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const COOKIE = 'dogapp_sid';
const SESSION_ID = generateSessionId();
const CSRF = generateCsrfToken();
const DATE = '2026-10-30';
const pathFor = (date = DATE, shift = 'manana', exerciseId = EXERCISE_ID, petId = PET_ID) =>
  `/api/pets/${petId}/day/${date}/shifts/${shift}/exercises/${exerciseId}`;
const BODY = { levelId: LEVEL_ID, score: 3, notes: 'Bien' };

const storedLog: ShiftTrainingLog = {
  id: randomUUID(),
  petId: PET_ID,
  petName: 'Luna',
  exerciseId: EXERCISE_ID,
  exerciseName: 'Sentado',
  levelId: LEVEL_ID,
  difficulty: 'facil',
  shift: 'manana',
  trainedOn: DATE,
  score: 3,
  notes: 'Bien',
  createdAt: '2026-10-30T10:00:00.000Z',
  updatedAt: '2026-10-30T10:00:00.000Z',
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
  const planRepository = {
    getPlan: vi.fn<PlanRepository['getPlan']>(),
    getDay: vi.fn<PlanRepository['getDay']>(),
    replacePlan: vi.fn<PlanRepository['replacePlan']>(),
    scoreExercise: vi
      .fn<PlanRepository['scoreExercise']>()
      .mockResolvedValue({ scored: true, trainingLog: storedLog }),
    deleteScore: vi.fn<PlanRepository['deleteScore']>().mockResolvedValue({ removed: true }),
  };
  const app = createApp(
    testAppDeps({ checkDatabase: async () => true, authService, planRepository, securityLogger }),
  );
  return { app, planRepository, lines };
};

const cookie = `${COOKIE}=${SESSION_ID}`;
const put = (app: ReturnType<typeof createApp>, path: string, body: unknown = BODY) =>
  request(app)
    .put(path)
    .set('Cookie', cookie)
    .set('Origin', TEST_APP_ORIGIN)
    .set('X-CSRF-Token', CSRF)
    .set('Content-Type', 'application/json')
    .send(JSON.stringify(body));

const del = (app: ReturnType<typeof createApp>, path: string) =>
  request(app)
    .delete(path)
    .set('Cookie', cookie)
    .set('Origin', TEST_APP_ORIGIN)
    .set('X-CSRF-Token', CSRF);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('PUT /api/pets/:petId/day/:date/shifts/:shift/exercises/:exerciseId: protecciones', () => {
  it('sin sesión responde 401 y no toca el repositorio', async () => {
    const { app, planRepository } = setup();
    const response = await request(app).put(pathFor()).set('Origin', TEST_APP_ORIGIN);
    expect(response.status).toBe(401);
    expect(planRepository.scoreExercise).not.toHaveBeenCalled();
  });

  it('sin token CSRF o con uno incorrecto responde 403', async () => {
    const { app, planRepository } = setup();
    const base = () =>
      request(app)
        .put(pathFor())
        .set('Cookie', cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('Content-Type', 'application/json');
    expect((await base().send(JSON.stringify(BODY))).status).toBe(403);
    expect((await base().set('X-CSRF-Token', 'incorrecto').send(JSON.stringify(BODY))).status).toBe(
      403,
    );
    expect(planRepository.scoreExercise).not.toHaveBeenCalled();
  });

  it('rechaza un Origin ajeno y un Content-Type que no es JSON', async () => {
    const { app, planRepository } = setup();
    const foreign = await request(app)
      .put(pathFor())
      .set('Cookie', cookie)
      .set('Origin', 'https://malo.example')
      .set('X-CSRF-Token', CSRF)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(BODY));
    expect(foreign.status).toBe(403);
    const text = await request(app)
      .put(pathFor())
      .set('Cookie', cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', CSRF)
      .set('Content-Type', 'text/plain')
      .send('x');
    expect(text.status).toBe(415);
    expect(planRepository.scoreExercise).not.toHaveBeenCalled();
  });

  it('las respuestas no se guardan en cachés', async () => {
    const { app } = setup();
    expect((await put(app, pathFor())).headers['cache-control']).toMatch(/no-store/);
  });
});

describe('PUT .../exercises/:exerciseId: operación', () => {
  it('devuelve 200 con { trainingLog } y pasa al repositorio el usuario de la sesión y la ruta', async () => {
    const { app, planRepository } = setup();
    const response = await put(app, pathFor());

    expect(response.status).toBe(200);
    expect(trainingDayScoreResponseSchema.parse(response.body).trainingLog.shift).toBe('manana');
    expect(planRepository.scoreExercise).toHaveBeenCalledWith(
      USER.id,
      PET_ID,
      DATE,
      'manana',
      EXERCISE_ID,
      BODY,
    );
    expect(JSON.stringify(response.body)).not.toContain(USER.id);
  });

  it('repetir la misma petición da el mismo 200 (no 201) cada vez', async () => {
    const { app } = setup();
    expect((await put(app, pathFor())).status).toBe(200);
    expect((await put(app, pathFor())).status).toBe(200);
  });

  it('las observaciones son opcionales y una vacía equivale a null; la puntuación 0 es válida', async () => {
    const { app, planRepository } = setup();
    expect((await put(app, pathFor(), { levelId: LEVEL_ID, score: 0, notes: '  ' })).status).toBe(
      200,
    );
    expect(planRepository.scoreExercise).toHaveBeenLastCalledWith(
      USER.id,
      PET_ID,
      DATE,
      'manana',
      EXERCISE_ID,
      { levelId: LEVEL_ID, score: 0, notes: null },
    );
    expect((await put(app, pathFor(), { levelId: LEVEL_ID, score: 4 })).status).toBe(200);
  });
});

describe('PUT .../exercises/:exerciseId: fechas (Europe/Madrid)', () => {
  const at = (iso: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) });

  it('admite hoy y hace 30 días', async () => {
    at('2026-10-30T12:00:00Z');
    const { app, planRepository } = setup();
    expect((await put(app, pathFor('2026-10-30'))).status).toBe(200);
    expect((await put(app, pathFor('2026-09-30'))).status).toBe(200);
    expect(planRepository.scoreExercise).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['hace 31 días', '2026-09-29', 'La fecha no puede ser anterior a 30 días'],
    ['una fecha futura', '2026-10-31', 'La fecha no puede ser futura'],
  ])('rechaza %s con 400 sin tocar el repositorio', async (_name, date, message) => {
    at('2026-10-30T12:00:00Z');
    const { app, planRepository } = setup();
    const response = await put(app, pathFor(date));
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details).toEqual([{ path: 'date', message }]);
    expect(planRepository.scoreExercise).not.toHaveBeenCalled();
  });

  it('«hoy» es el de Madrid, no el UTC', async () => {
    // 23:30 UTC del 30 de octubre: en Madrid ya es el 31.
    at('2026-10-30T23:30:00Z');
    const { app } = setup();
    expect((await put(app, pathFor('2026-10-31'))).status).toBe(200);
    expect((await put(app, pathFor('2026-11-01'))).status).toBe(400);
    // Y hace 30 días se cuenta desde el 31: el 1 de octubre sí, el 30 de septiembre no.
    expect((await put(app, pathFor('2026-10-01'))).status).toBe(200);
    expect((await put(app, pathFor('2026-09-30'))).status).toBe(400);
  });

  it('justo después de medianoche en Madrid (22:30 UTC en verano) ya cuenta el día siguiente', async () => {
    at('2026-07-14T22:30:00Z');
    const { app } = setup();
    expect((await put(app, pathFor('2026-07-15'))).status).toBe(200);
    expect((await put(app, pathFor('2026-07-16'))).status).toBe(400);
  });

  it.each(['2026-02-30', '2026-13-01', '30-10-2026', 'hoy'])(
    'una fecha mal formada (%s) es 400',
    async (date) => {
      const { app, planRepository } = setup();
      expect((await put(app, pathFor(date))).status).toBe(400);
      expect(planRepository.scoreExercise).not.toHaveBeenCalled();
    },
  );
});

describe('PUT .../exercises/:exerciseId: validación (400/404)', () => {
  it('un turno desconocido es 400', async () => {
    const { app, planRepository } = setup();
    const response = await put(app, pathFor(DATE, 'madrugada'));
    expect(response.status).toBe(400);
    expect(planRepository.scoreExercise).not.toHaveBeenCalled();
  });

  it('identificadores que no son UUID son 404, sin tocar el repositorio', async () => {
    const { app, planRepository } = setup();
    expect((await put(app, pathFor(DATE, 'manana', EXERCISE_ID, 'no-uuid'))).status).toBe(404);
    expect((await put(app, pathFor(DATE, 'manana', 'no-uuid'))).status).toBe(404);
    expect(planRepository.scoreExercise).not.toHaveBeenCalled();
  });

  it.each([
    ['sin nivel', { score: 3 }],
    ['sin puntuación', { levelId: LEVEL_ID }],
    ['puntuación 5', { levelId: LEVEL_ID, score: 5 }],
    ['puntuación negativa', { levelId: LEVEL_ID, score: -1 }],
    ['puntuación decimal', { levelId: LEVEL_ID, score: 2.5 }],
    ['puntuación como texto', { levelId: LEVEL_ID, score: '3' }],
    ['nivel que no es UUID', { levelId: 'x', score: 3 }],
    ['observaciones demasiado largas', { levelId: LEVEL_ID, score: 3, notes: 'a'.repeat(1001) }],
    ['userId en el cuerpo', { ...BODY, userId: randomUUID() }],
    ['shift en el cuerpo', { ...BODY, shift: 'noche' }],
    ['exerciseId en el cuerpo', { ...BODY, exerciseId: randomUUID() }],
    ['petId en el cuerpo', { ...BODY, petId: randomUUID() }],
    ['trainedOn en el cuerpo', { ...BODY, trainedOn: DATE }],
    ['un cuerpo que no es un objeto', []],
  ])('rechaza %s con 400 sin tocar el repositorio', async (_name, body) => {
    const { app, planRepository, lines } = setup();
    const response = await put(app, pathFor(), body);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(planRepository.scoreExercise).not.toHaveBeenCalled();
    expect(lines.some((line) => line.includes('validation_failed'))).toBe(true);
  });

  it('los details no incluyen valores enviados ni claves desconocidas', async () => {
    const { app } = setup();
    const response = await put(app, pathFor(), { ...BODY, claveRara: 'valor-secreto-9' });
    const text = JSON.stringify(response.body);
    expect(text).not.toContain('valor-secreto-9');
    expect(text).not.toContain('claveRara');
  });
});

describe('PUT .../exercises/:exerciseId: resultados del repositorio', () => {
  const reply = async (result: ScoreExerciseResult) => {
    const { app, planRepository } = setup();
    planRepository.scoreExercise.mockResolvedValue(result);
    return put(app, pathFor());
  };

  it.each([
    ['pet_not_found', 'Mascota no encontrada'],
    ['exercise_not_found', 'Ejercicio no encontrado'],
    ['level_not_found', 'Nivel no encontrado'],
  ] as const)('%s es 404', async (reason, message) => {
    const response = await reply({ scored: false, reason });
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: { code: 'NOT_FOUND', message } });
  });

  it('un nivel de otro ejercicio es 400 sobre levelId', async () => {
    const response = await reply({ scored: false, reason: 'level_exercise_mismatch' });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details).toEqual([
      { path: 'levelId', message: 'El nivel debe ser del ejercicio indicado' },
    ]);
  });

  it('un turno desactivado es 409 SHIFT_DISABLED', async () => {
    const response = await reply({ scored: false, reason: 'shift_disabled' });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('SHIFT_DISABLED');
  });

  it('un ejercicio fuera del plan es 409 EXERCISE_NOT_IN_PLAN', async () => {
    const response = await reply({ scored: false, reason: 'exercise_not_in_plan' });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('EXERCISE_NOT_IN_PLAN');
  });

  it('un fallo del repositorio es un 500 genérico sin detalles internos', async () => {
    const { app, planRepository } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    planRepository.scoreExercise.mockRejectedValue(new Error('relation "training_logs" broke'));
    const response = await put(app, pathFor());
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('training_logs');
  });
});

describe('DELETE .../exercises/:exerciseId: protecciones', () => {
  it('sin sesión responde 401 y no toca el repositorio', async () => {
    const { app, planRepository } = setup();
    const response = await request(app).delete(pathFor()).set('Origin', TEST_APP_ORIGIN);
    expect(response.status).toBe(401);
    expect(planRepository.deleteScore).not.toHaveBeenCalled();
  });

  it('sin token CSRF o con uno incorrecto responde 403', async () => {
    const { app, planRepository } = setup();
    const base = () =>
      request(app).delete(pathFor()).set('Cookie', cookie).set('Origin', TEST_APP_ORIGIN);
    expect((await base()).status).toBe(403);
    expect((await base().set('X-CSRF-Token', 'incorrecto')).status).toBe(403);
    expect(planRepository.deleteScore).not.toHaveBeenCalled();
  });

  it('rechaza un Origin ajeno o ausente con 403 ORIGIN_NOT_ALLOWED', async () => {
    const { app, planRepository } = setup();
    const base = () =>
      request(app).delete(pathFor()).set('Cookie', cookie).set('X-CSRF-Token', CSRF);
    const foreign = await base().set('Origin', 'https://malo.example');
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    expect((await base()).status).toBe(403);
    expect(planRepository.deleteScore).not.toHaveBeenCalled();
  });

  it('no exige cuerpo ni Content-Type JSON', async () => {
    const { app } = setup();
    expect((await del(app, pathFor())).status).toBe(204);
  });

  it('las respuestas no se guardan en cachés', async () => {
    const { app } = setup();
    expect((await del(app, pathFor())).headers['cache-control']).toMatch(/no-store/);
  });
});

describe('DELETE .../exercises/:exerciseId: operación', () => {
  it('responde 204 sin cuerpo y pasa al repositorio el usuario de la sesión y la ruta', async () => {
    const { app, planRepository } = setup();
    const response = await del(app, pathFor());
    expect(response.status).toBe(204);
    expect(response.text).toBe('');
    expect(planRepository.deleteScore).toHaveBeenCalledWith(
      USER.id,
      PET_ID,
      DATE,
      'manana',
      EXERCISE_ID,
    );
  });

  it('no usa la puntuación ni el reemplazo del plan', async () => {
    const { app, planRepository } = setup();
    await del(app, pathFor());
    expect(planRepository.scoreExercise).not.toHaveBeenCalled();
    expect(planRepository.replacePlan).not.toHaveBeenCalled();
  });
});

describe('DELETE .../exercises/:exerciseId: fechas (Europe/Madrid)', () => {
  const at = (iso: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) });

  it('admite hoy y hace 30 días', async () => {
    at('2026-10-30T12:00:00Z');
    const { app, planRepository } = setup();
    expect((await del(app, pathFor('2026-10-30'))).status).toBe(204);
    expect((await del(app, pathFor('2026-09-30'))).status).toBe(204);
    expect(planRepository.deleteScore).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['hace 31 días', '2026-09-29', 'La fecha no puede ser anterior a 30 días'],
    ['una fecha futura', '2026-10-31', 'La fecha no puede ser futura'],
  ])('rechaza %s con 400 sin tocar el repositorio', async (_name, date, message) => {
    at('2026-10-30T12:00:00Z');
    const { app, planRepository } = setup();
    const response = await del(app, pathFor(date));
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details).toEqual([{ path: 'date', message }]);
    expect(planRepository.deleteScore).not.toHaveBeenCalled();
  });

  it('«hoy» es el de Madrid, no el UTC', async () => {
    // 23:30 UTC del 30 de octubre: en Madrid ya es el 31.
    at('2026-10-30T23:30:00Z');
    const { app } = setup();
    expect((await del(app, pathFor('2026-10-31'))).status).toBe(204);
    expect((await del(app, pathFor('2026-11-01'))).status).toBe(400);
    expect((await del(app, pathFor('2026-10-01'))).status).toBe(204);
    expect((await del(app, pathFor('2026-09-30'))).status).toBe(400);
  });

  it.each(['2026-02-30', '2026-13-01', '30-10-2026', 'hoy'])(
    'una fecha mal formada (%s) es 400',
    async (date) => {
      const { app, planRepository } = setup();
      expect((await del(app, pathFor(date))).status).toBe(400);
      expect(planRepository.deleteScore).not.toHaveBeenCalled();
    },
  );
});

describe('DELETE .../exercises/:exerciseId: validación (400/404)', () => {
  it('un turno desconocido es 400', async () => {
    const { app, planRepository } = setup();
    const response = await del(app, pathFor(DATE, 'madrugada'));
    expect(response.status).toBe(400);
    expect(planRepository.deleteScore).not.toHaveBeenCalled();
  });

  it('identificadores que no son UUID son 404, sin tocar el repositorio', async () => {
    const { app, planRepository } = setup();
    expect((await del(app, pathFor(DATE, 'manana', EXERCISE_ID, 'no-uuid'))).status).toBe(404);
    expect((await del(app, pathFor(DATE, 'manana', 'no-uuid'))).status).toBe(404);
    expect(planRepository.deleteScore).not.toHaveBeenCalled();
  });
});

describe('DELETE .../exercises/:exerciseId: resultados del repositorio', () => {
  const reply = async (result: DeleteScoreResult) => {
    const { app, planRepository } = setup();
    planRepository.deleteScore.mockResolvedValue(result);
    return del(app, pathFor());
  };

  it.each([
    ['pet_not_found', 'Mascota no encontrada'],
    ['exercise_not_found', 'Ejercicio no encontrado'],
    ['score_not_found', 'Puntuación no encontrada'],
  ] as const)('%s es 404', async (reason, message) => {
    const response = await reply({ removed: false, reason });
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: { code: 'NOT_FOUND', message } });
  });

  it('un turno desactivado es 409 SHIFT_DISABLED', async () => {
    const response = await reply({ removed: false, reason: 'shift_disabled' });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('SHIFT_DISABLED');
  });

  it('un ejercicio fuera del plan es 409 EXERCISE_NOT_IN_PLAN', async () => {
    const response = await reply({ removed: false, reason: 'exercise_not_in_plan' });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('EXERCISE_NOT_IN_PLAN');
  });

  it('un fallo del repositorio es un 500 genérico sin detalles internos', async () => {
    const { app, planRepository } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    planRepository.deleteScore.mockRejectedValue(new Error('relation "training_logs" broke'));
    const response = await del(app, pathFor());
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('training_logs');
  });
});
