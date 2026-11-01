import { randomUUID } from 'node:crypto';
import {
  trainingPlanResponseSchema,
  type TrainingPlan,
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
const PLAN_PATH = `/api/pets/${PET_ID}/plan`;

const SHIFTS: readonly TrainingShift[] = ['casa', 'manana', 'tarde', 'noche'];

const exercise = (id: string, name: string) => ({
  id,
  scope: 'global' as const,
  name,
  category: 'obediencia' as const,
  description: null,
  levels: [
    {
      id: randomUUID(),
      difficulty: 'facil' as const,
      instructions: 'Instrucciones',
      successCriteria: 'Criterio',
    },
  ],
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
});

const PLAN: TrainingPlan = {
  shifts: SHIFTS.map((shift) => ({
    shift,
    enabled: shift !== 'tarde',
    items:
      shift === 'casa'
        ? [
            { id: randomUUID(), position: 0, exercise: exercise(EXERCISE_B, 'Quieto') },
            { id: randomUUID(), position: 1, exercise: exercise(EXERCISE_A, 'Sentado') },
          ]
        : [],
  })),
};

const planBody = (
  lists: Partial<Record<TrainingShift, string[]>> = {},
  order: readonly TrainingShift[] = SHIFTS,
) => ({
  shifts: order.map((shift) => ({
    shift,
    enabled: shift !== 'tarde',
    exerciseIds: lists[shift] ?? [],
  })),
});

const manyIds = (count: number): string[] => Array.from({ length: count }, () => randomUUID());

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
    getPlan: vi.fn<PlanRepository['getPlan']>().mockResolvedValue(PLAN),
    getDay: vi.fn<PlanRepository['getDay']>(),
    replacePlan: vi
      .fn<PlanRepository['replacePlan']>()
      .mockResolvedValue({ replaced: true, plan: PLAN }),
    scoreExercise: vi.fn<PlanRepository['scoreExercise']>(),
  };
  const app = createApp(
    testAppDeps({ checkDatabase: async () => true, authService, planRepository, securityLogger }),
  );
  return { app, authService, planRepository, lines };
};

const cookie = `${COOKIE}=${SESSION_ID}`;

const authedGet = (app: ReturnType<typeof createApp>, path: string) =>
  request(app).get(path).set('Cookie', cookie);

const authedPut = (app: ReturnType<typeof createApp>, path: string, body?: unknown) => {
  const req = request(app)
    .put(path)
    .set('Cookie', cookie)
    .set('Origin', TEST_APP_ORIGIN)
    .set('X-CSRF-Token', CSRF);
  return body === undefined
    ? req
    : req.set('Content-Type', 'application/json').send(JSON.stringify(body));
};

afterEach(() => vi.restoreAllMocks());

describe('/api/pets/:petId/plan: autenticación y CSRF', () => {
  it.each(['get', 'put'] as const)(
    '%s sin sesión responde 401 y no toca el repositorio',
    async (method) => {
      const { app, planRepository } = setup();
      const response = await request(app)[method](PLAN_PATH).set('Origin', TEST_APP_ORIGIN);
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
      expect(planRepository.getPlan).not.toHaveBeenCalled();
      expect(planRepository.replacePlan).not.toHaveBeenCalled();
    },
  );

  it('PUT sin token CSRF o con uno incorrecto responde 403', async () => {
    const { app, planRepository } = setup();
    const base = () =>
      request(app)
        .put(PLAN_PATH)
        .set('Cookie', cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('Content-Type', 'application/json');
    const body = JSON.stringify(planBody());
    expect((await base().send(body)).status).toBe(403);
    expect((await base().set('X-CSRF-Token', 'incorrecto').send(body)).status).toBe(403);
    expect(planRepository.replacePlan).not.toHaveBeenCalled();
  });

  it('PUT rechaza un Origin ajeno', async () => {
    const { app, planRepository } = setup();
    const response = await request(app)
      .put(PLAN_PATH)
      .set('Cookie', cookie)
      .set('Origin', 'https://malo.example')
      .set('X-CSRF-Token', CSRF)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(planBody()));
    expect(response.status).toBe(403);
    expect(planRepository.replacePlan).not.toHaveBeenCalled();
  });

  it('PUT exige Content-Type JSON (415)', async () => {
    const { app, planRepository } = setup();
    const response = await request(app)
      .put(PLAN_PATH)
      .set('Cookie', cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', CSRF)
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify(planBody()));
    expect(response.status).toBe(415);
    expect(planRepository.replacePlan).not.toHaveBeenCalled();
  });

  it('las respuestas no se guardan en cachés', async () => {
    const { app } = setup();
    expect((await authedGet(app, PLAN_PATH)).headers['cache-control']).toMatch(/no-store/);
    expect((await authedPut(app, PLAN_PATH, planBody())).headers['cache-control']).toMatch(
      /no-store/,
    );
  });

  it('el router de mascotas sigue resolviendo sus propias rutas', async () => {
    const { app } = setup();
    // /api/pets/:petId (sin /plan) no la captura el router del plan: usa el repositorio de mascotas,
    // que en esta prueba no está disponible y falla de forma visible (500 genérico, no 200).
    const response = await authedGet(app, `/api/pets/${PET_ID}`);
    expect(response.status).toBe(500);
  });
});

describe('GET /api/pets/:petId/plan', () => {
  it('devuelve 200 con el plan de la mascota del usuario de la sesión', async () => {
    const { app, planRepository } = setup();
    const response = await authedGet(app, PLAN_PATH);

    expect(response.status).toBe(200);
    expect(trainingPlanResponseSchema.parse(response.body).plan).toEqual(PLAN);
    expect(planRepository.getPlan).toHaveBeenCalledWith(USER.id, PET_ID);
    expect(JSON.stringify(response.body)).not.toContain(USER.id);
  });

  it('una mascota inexistente o ajena responde 404', async () => {
    const { app, planRepository } = setup();
    planRepository.getPlan.mockResolvedValue(null);
    const response = await authedGet(app, PLAN_PATH);
    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Mascota no encontrada' },
    });
  });

  it('un identificador que no es UUID responde 404 sin consultar el repositorio', async () => {
    const { app, planRepository } = setup();
    expect((await authedGet(app, '/api/pets/no-es-uuid/plan')).status).toBe(404);
    expect(planRepository.getPlan).not.toHaveBeenCalled();
  });

  it('un fallo del repositorio es un 500 genérico sin detalles internos', async () => {
    const { app, planRepository } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    planRepository.getPlan.mockRejectedValue(new Error('relation "pet_plan_items" does not exist'));
    const response = await authedGet(app, PLAN_PATH);
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('pet_plan_items');
  });
});

describe('PUT /api/pets/:petId/plan', () => {
  it('sustituye el plan con el propietario de la sesión y devuelve 200 con el plan', async () => {
    const { app, planRepository } = setup();
    const response = await authedPut(
      app,
      PLAN_PATH,
      planBody({ casa: [EXERCISE_B, EXERCISE_A], noche: [EXERCISE_A] }),
    );

    expect(response.status).toBe(200);
    expect(trainingPlanResponseSchema.parse(response.body).plan).toEqual(PLAN);
    expect(planRepository.replacePlan).toHaveBeenCalledTimes(1);
    expect(planRepository.replacePlan).toHaveBeenCalledWith(USER.id, PET_ID, {
      shifts: [
        { shift: 'casa', enabled: true, exerciseIds: [EXERCISE_B, EXERCISE_A] },
        { shift: 'manana', enabled: true, exerciseIds: [] },
        { shift: 'tarde', enabled: false, exerciseIds: [] },
        { shift: 'noche', enabled: true, exerciseIds: [EXERCISE_A] },
      ],
    });
  });

  it('entrega los turnos al repositorio siempre en el orden de presentación', async () => {
    const { app, planRepository } = setup();
    const response = await authedPut(
      app,
      PLAN_PATH,
      planBody({}, ['noche', 'tarde', 'manana', 'casa']),
    );
    expect(response.status).toBe(200);
    const sent = planRepository.replacePlan.mock.calls[0]?.[2];
    expect(sent?.shifts.map((s) => s.shift)).toEqual(['casa', 'manana', 'tarde', 'noche']);
  });

  it('admite exactamente 30 ejercicios en un turno', async () => {
    const { app, planRepository } = setup();
    const response = await authedPut(app, PLAN_PATH, planBody({ casa: manyIds(30) }));
    expect(response.status).toBe(200);
    expect(planRepository.replacePlan).toHaveBeenCalledTimes(1);
  });

  describe('límite de ejercicios por turno', () => {
    it('más de 30 en un turno responde 409 PLAN_LIMIT_REACHED, sin details y sin tocar el repositorio', async () => {
      const { app, planRepository, lines } = setup();
      const response = await authedPut(app, PLAN_PATH, planBody({ tarde: manyIds(31) }));

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        error: {
          code: 'PLAN_LIMIT_REACHED',
          message: 'Un turno admite como máximo 30 ejercicios',
        },
      });
      expect(planRepository.replacePlan).not.toHaveBeenCalled();
      // Sin evento de seguridad: ni `plan_limit_reached` ni `validation_failed`.
      expect(lines).toEqual([]);
    });

    it('varios turnos por encima del máximo también responden 409', async () => {
      const { app, planRepository } = setup();
      const response = await authedPut(
        app,
        PLAN_PATH,
        planBody({ casa: manyIds(31), noche: manyIds(40) }),
      );
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('PLAN_LIMIT_REACHED');
      expect(planRepository.replacePlan).not.toHaveBeenCalled();
    });

    it('el exceso junto a otro problema del cuerpo es un 400 de validación', async () => {
      const { app, planRepository, lines } = setup();
      const response = await authedPut(app, PLAN_PATH, {
        ...planBody({ casa: manyIds(31) }),
        userId: USER.id,
      });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(planRepository.replacePlan).not.toHaveBeenCalled();
      expect(lines.some((line) => line.includes('validation_failed'))).toBe(true);
    });
  });

  describe('validación del cuerpo (400)', () => {
    const lists = { casa: [EXERCISE_A] };
    it.each([
      ['un userId en el cuerpo', { ...planBody(lists), userId: USER.id }],
      ['un campo desconocido', { ...planBody(lists), extra: true }],
      ['faltan turnos', { shifts: planBody(lists).shifts.slice(0, 3) }],
      [
        'un turno repetido',
        { shifts: [...planBody(lists).shifts.slice(0, 3), planBody().shifts[0]] },
      ],
      [
        'un turno desconocido',
        {
          shifts: [
            ...planBody(lists).shifts.slice(0, 3),
            { shift: 'madrugada', enabled: true, exerciseIds: [] },
          ],
        },
      ],
      [
        'un estado que no es booleano',
        { shifts: planBody(lists).shifts.map((s) => ({ ...s, enabled: 'si' })) },
      ],
      ['un ejercicio repetido en un turno', planBody({ casa: [EXERCISE_A, EXERCISE_A] })],
      ['un ejercicio que no es UUID', planBody({ casa: ['no-es-uuid'] })],
      ['un cuerpo que no es un objeto', []],
      ['sin turnos', {}],
    ])('rechaza %s sin tocar el repositorio', async (_name, body) => {
      const { app, planRepository } = setup();
      const response = await authedPut(app, PLAN_PATH, body);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(planRepository.replacePlan).not.toHaveBeenCalled();
    });

    it('los details no incluyen el valor enviado ni el nombre de claves desconocidas', async () => {
      const { app } = setup();
      const response = await authedPut(app, PLAN_PATH, {
        ...planBody({ casa: ['valor-secreto-123'] }),
        claveRara: 1,
      });
      expect(response.status).toBe(400);
      const text = JSON.stringify(response.body);
      expect(text).not.toContain('valor-secreto-123');
      expect(text).not.toContain('claveRara');
    });

    it('JSON mal formado responde 400 INVALID_JSON', async () => {
      const { app, planRepository } = setup();
      const response = await request(app)
        .put(PLAN_PATH)
        .set('Cookie', cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('X-CSRF-Token', CSRF)
        .set('Content-Type', 'application/json')
        .send('{"shifts":');
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('INVALID_JSON');
      expect(planRepository.replacePlan).not.toHaveBeenCalled();
    });
  });

  describe('mascota y ejercicios', () => {
    it('una mascota inexistente o ajena responde 404', async () => {
      const { app, planRepository } = setup();
      planRepository.replacePlan.mockResolvedValue({ replaced: false, reason: 'pet_not_found' });
      const response = await authedPut(app, PLAN_PATH, planBody({ casa: [EXERCISE_A] }));
      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        error: { code: 'NOT_FOUND', message: 'Mascota no encontrada' },
      });
    });

    it('un ejercicio inexistente o no accesible responde 404', async () => {
      const { app, planRepository } = setup();
      planRepository.replacePlan.mockResolvedValue({
        replaced: false,
        reason: 'exercise_not_found',
      });
      const response = await authedPut(app, PLAN_PATH, planBody({ casa: [EXERCISE_A] }));
      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        error: { code: 'NOT_FOUND', message: 'Ejercicio no encontrado' },
      });
    });

    it('un identificador de mascota que no es UUID responde 404 sin consultar el repositorio', async () => {
      const { app, planRepository } = setup();
      const response = await authedPut(app, '/api/pets/no-es-uuid/plan', planBody());
      expect(response.status).toBe(404);
      expect(planRepository.replacePlan).not.toHaveBeenCalled();
    });

    it('un fallo del repositorio es un 500 genérico sin detalles internos', async () => {
      const { app, planRepository } = setup();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      planRepository.replacePlan.mockRejectedValue(new Error('violates check constraint'));
      const response = await authedPut(app, PLAN_PATH, planBody());
      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe('INTERNAL_ERROR');
      expect(JSON.stringify(response.body)).not.toContain('constraint');
    });
  });
});
