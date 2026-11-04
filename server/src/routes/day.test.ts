import { randomUUID } from 'node:crypto';
import {
  trainingDayResponseSchema,
  type TrainingDay,
  type TrainingShift,
} from '@dog-training/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { generateCsrfToken, generateSessionId } from '../auth/sessionTokens.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';
import type { PlanRepository } from '../trainingPlan/planRepository.js';

const USER = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'ana@example.com' };
const PET_ID = '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10';
const EXERCISE_A = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const EXERCISE_B = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b02';
const COOKIE = 'dogapp_sid';
const SESSION_ID = generateSessionId();
const CSRF = generateCsrfToken();
const DAY_PATH = `/api/pets/${PET_ID}/day`;
const SHIFTS: readonly TrainingShift[] = ['casa', 'manana', 'tarde', 'noche'];

const LEVEL_A = randomUUID();

const exercise = (id: string, name: string, levelId = randomUUID()) => ({
  id,
  scope: 'global' as const,
  name,
  category: 'obediencia' as const,
  description: null,
  levels: [
    {
      id: levelId,
      difficulty: 'facil' as const,
      instructions: 'Instrucciones',
      successCriteria: 'Criterio',
    },
  ],
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
});

const log = (shift: TrainingShift | null, exerciseId: string, name: string, date: string) => ({
  id: randomUUID(),
  petId: PET_ID,
  petName: 'Luna',
  exerciseId,
  exerciseName: name,
  levelId: LEVEL_A,
  difficulty: 'facil' as const,
  shift,
  trainedOn: date,
  score: 3,
  notes: null,
  createdAt: '2026-10-30T10:00:00.000Z',
  updatedAt: '2026-10-30T10:00:00.000Z',
});

const dayFor = (date: string): TrainingDay => ({
  date,
  shifts: SHIFTS.map((shift) => ({
    shift,
    enabled: shift !== 'tarde',
    entries:
      shift === 'casa'
        ? [
            {
              exercise: exercise(EXERCISE_A, 'Sentado', LEVEL_A),
              planned: true,
              suggestedLevelId: LEVEL_A,
              log: { ...log('casa', EXERCISE_A, 'Sentado', date), shift: 'casa' as const },
            },
            {
              exercise: exercise(EXERCISE_B, 'Quieto'),
              planned: false,
              suggestedLevelId: null,
              log: { ...log('casa', EXERCISE_B, 'Quieto', date), shift: 'casa' as const },
            },
          ]
        : [],
  })),
  legacyLogs: [{ ...log(null, EXERCISE_A, 'Sentado', date), shift: null }],
});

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
    getDay: vi
      .fn<PlanRepository['getDay']>()
      .mockImplementation(async (_user, _pet, date) => dayFor(date)),
    replacePlan: vi.fn<PlanRepository['replacePlan']>(),
    scoreExercise: vi.fn<PlanRepository['scoreExercise']>(),
    deleteScore: vi.fn<PlanRepository['deleteScore']>(),
  };
  const app = createApp(
    testAppDeps({ checkDatabase: async () => true, authService, planRepository, securityLogger }),
  );
  return { app, planRepository, lines };
};

const cookie = `${COOKIE}=${SESSION_ID}`;
const authedGet = (app: ReturnType<typeof createApp>, path: string) =>
  request(app).get(path).set('Cookie', cookie);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('GET /api/pets/:petId/day: autenticación', () => {
  it('sin sesión responde 401 y no toca el repositorio', async () => {
    const { app, planRepository } = setup();
    const response = await request(app).get(DAY_PATH);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(planRepository.getDay).not.toHaveBeenCalled();
  });

  it('las respuestas no se guardan en cachés', async () => {
    const { app } = setup();
    expect((await authedGet(app, `${DAY_PATH}?date=2026-10-30`)).headers['cache-control']).toMatch(
      /no-store/,
    );
  });

  it('es de solo lectura: no admite escritura en esta ruta', async () => {
    const { app, planRepository } = setup();
    for (const method of ['post', 'put', 'delete'] as const) {
      const response = await request(app)
        [method](DAY_PATH)
        .set('Cookie', cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('X-CSRF-Token', CSRF)
        .set('Content-Type', 'application/json')
        .send('{}');
      expect(response.status).toBe(404);
    }
    expect(planRepository.getDay).not.toHaveBeenCalled();
  });
});

describe('GET /api/pets/:petId/day: operación', () => {
  it('devuelve 200 con la vista del día de la mascota del usuario de la sesión', async () => {
    const { app, planRepository } = setup();
    const response = await authedGet(app, `${DAY_PATH}?date=2026-10-30`);

    expect(response.status).toBe(200);
    expect(planRepository.getDay).toHaveBeenCalledWith(USER.id, PET_ID, '2026-10-30');
    const day = trainingDayResponseSchema.parse(response.body).day;
    expect(day.date).toBe('2026-10-30');
    expect(day.shifts.map((s) => s.shift)).toEqual(['casa', 'manana', 'tarde', 'noche']);
    // Los del plan primero y después los que ya no están en él.
    expect(day.shifts[0]?.entries.map((e) => [e.exercise.name, e.planned])).toEqual([
      ['Sentado', true],
      ['Quieto', false],
    ]);
    expect(day.legacyLogs).toHaveLength(1);
    expect(JSON.stringify(response.body)).not.toContain(USER.id);
  });

  it('sin fecha usa hoy en Europe/Madrid, no el día UTC', async () => {
    // 23:30 UTC del 30 de octubre: en Madrid (UTC+1 tras el cambio de hora) ya es el 31.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-30T23:30:00Z') });
    const { app, planRepository } = setup();
    const response = await authedGet(app, DAY_PATH);

    expect(response.status).toBe(200);
    expect(planRepository.getDay).toHaveBeenCalledWith(USER.id, PET_ID, '2026-10-31');
    expect(response.body.day.date).toBe('2026-10-31');
  });

  it('admite cualquier fecha real, también anterior a 30 días (solo consulta)', async () => {
    const { app, planRepository } = setup();
    for (const date of ['2020-01-01', '2024-02-29', '2026-10-01']) {
      expect((await authedGet(app, `${DAY_PATH}?date=${date}`)).status).toBe(200);
      expect(planRepository.getDay).toHaveBeenLastCalledWith(USER.id, PET_ID, date);
    }
  });

  it('una mascota inexistente o ajena responde 404', async () => {
    const { app, planRepository } = setup();
    planRepository.getDay.mockResolvedValue(null);
    const response = await authedGet(app, `${DAY_PATH}?date=2026-10-30`);
    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Mascota no encontrada' },
    });
  });

  it('un identificador de mascota que no es UUID responde 404 sin consultar el repositorio', async () => {
    const { app, planRepository } = setup();
    expect((await authedGet(app, '/api/pets/no-es-uuid/day')).status).toBe(404);
    expect(planRepository.getDay).not.toHaveBeenCalled();
  });

  it('un fallo del repositorio es un 500 genérico sin detalles internos', async () => {
    const { app, planRepository } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    planRepository.getDay.mockRejectedValue(new Error('relation "pet_plan_items" does not exist'));
    const response = await authedGet(app, `${DAY_PATH}?date=2026-10-30`);
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('pet_plan_items');
  });
});

describe('GET /api/pets/:petId/day: validación de la consulta (400)', () => {
  it.each([
    ['una fecha inexistente', '?date=2026-02-30'],
    ['un mes inexistente', '?date=2026-13-01'],
    ['otro formato', '?date=30/10/2026'],
    ['sin ceros', '?date=2026-1-1'],
    ['texto', '?date=hoy'],
    ['una fecha vacía', '?date='],
    ['la fecha repetida', '?date=2026-10-30&date=2026-10-29'],
    ['un parámetro desconocido', '?date=2026-10-30&userId=x'],
  ])('rechaza %s sin tocar el repositorio', async (_name, query) => {
    const { app, planRepository } = setup();
    const response = await authedGet(app, `${DAY_PATH}${query}`);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(planRepository.getDay).not.toHaveBeenCalled();
  });

  it('los details no incluyen el valor enviado ni el nombre de parámetros desconocidos', async () => {
    const { app, lines } = setup();
    const response = await authedGet(app, `${DAY_PATH}?date=valor-secreto-9&claveRara=1`);
    expect(response.status).toBe(400);
    const text = JSON.stringify(response.body);
    expect(text).not.toContain('valor-secreto-9');
    expect(text).not.toContain('claveRara');
    expect(lines.some((line) => line.includes('validation_failed'))).toBe(true);
  });
});
