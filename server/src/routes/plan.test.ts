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
  shifts: SHIFTS.map((shift) => ({ shift, enabled: shift !== 'tarde' })),
  items: [
    { id: randomUUID(), position: 0, exercise: exercise(EXERCISE_B, 'Quieto') },
    { id: randomUUID(), position: 1, exercise: exercise(EXERCISE_A, 'Sentado') },
  ],
};

// Cuerpo del PUT: una sola lista común de ejercicios y el estado de los cuatro turnos (por defecto, todos
// activos salvo «tarde»).
const planBody = (
  exerciseIds: string[] = [],
  order: readonly TrainingShift[] = SHIFTS,
  isEnabled: (shift: TrainingShift) => boolean = (shift) => shift !== 'tarde',
) => ({
  exerciseIds,
  shifts: order.map((shift) => ({ shift, enabled: isEnabled(shift) })),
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
    deleteScore: vi.fn<PlanRepository['deleteScore']>(),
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

  it('devuelve una sola lista común y el estado de cada turno, sin ejercicios por turno', async () => {
    const { app } = setup();
    const response = await authedGet(app, PLAN_PATH);
    const plan = trainingPlanResponseSchema.parse(response.body).plan;
    expect(plan.items.map((item) => item.exercise.name)).toEqual(['Quieto', 'Sentado']);
    expect(plan.shifts).toEqual([
      { shift: 'casa', enabled: true },
      { shift: 'manana', enabled: true },
      { shift: 'tarde', enabled: false },
      { shift: 'noche', enabled: true },
    ]);
    for (const shift of response.body.plan.shifts) expect(shift).not.toHaveProperty('items');
  });

  it('un plan vacío con los cuatro turnos activos', async () => {
    const { app, planRepository } = setup();
    planRepository.getPlan.mockResolvedValue({
      shifts: SHIFTS.map((shift) => ({ shift, enabled: true })),
      items: [],
    });
    const response = await authedGet(app, PLAN_PATH);
    expect(response.status).toBe(200);
    expect(response.body.plan.items).toEqual([]);
    expect(response.body.plan.shifts.every((s: { enabled: boolean }) => s.enabled)).toBe(true);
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
    const response = await authedPut(app, PLAN_PATH, planBody([EXERCISE_B, EXERCISE_A]));

    expect(response.status).toBe(200);
    expect(trainingPlanResponseSchema.parse(response.body).plan).toEqual(PLAN);
    expect(planRepository.replacePlan).toHaveBeenCalledTimes(1);
    expect(planRepository.replacePlan).toHaveBeenCalledWith(USER.id, PET_ID, {
      exerciseIds: [EXERCISE_B, EXERCISE_A],
      shifts: [
        { shift: 'casa', enabled: true },
        { shift: 'manana', enabled: true },
        { shift: 'tarde', enabled: false },
        { shift: 'noche', enabled: true },
      ],
    });
  });

  it('entrega los turnos al repositorio siempre en el orden de presentación', async () => {
    const { app, planRepository } = setup();
    const response = await authedPut(
      app,
      PLAN_PATH,
      planBody([], ['noche', 'tarde', 'manana', 'casa']),
    );
    expect(response.status).toBe(200);
    const sent = planRepository.replacePlan.mock.calls[0]?.[2];
    expect(sent?.shifts.map((s) => s.shift)).toEqual(['casa', 'manana', 'tarde', 'noche']);
  });

  it('conserva el orden común de los ejercicios recibido', async () => {
    const { app, planRepository } = setup();
    const order = manyIds(5);
    await authedPut(app, PLAN_PATH, planBody(order));
    expect(planRepository.replacePlan.mock.calls[0]?.[2].exerciseIds).toEqual(order);
  });

  it('acepta un plan vacío (quitar todos los ejercicios)', async () => {
    const { app, planRepository } = setup();
    expect((await authedPut(app, PLAN_PATH, planBody([]))).status).toBe(200);
    expect(planRepository.replacePlan.mock.calls[0]?.[2].exerciseIds).toEqual([]);
  });

  it('acepta los cuatro turnos desactivados y cada combinación de estados', async () => {
    const { app, planRepository } = setup();
    const ids = [EXERCISE_A, EXERCISE_B];
    expect(
      (
        await authedPut(
          app,
          PLAN_PATH,
          planBody(ids, SHIFTS, () => false),
        )
      ).status,
    ).toBe(200);
    for (const only of SHIFTS) {
      const response = await authedPut(
        app,
        PLAN_PATH,
        planBody(ids, SHIFTS, (shift) => shift === only),
      );
      expect(response.status).toBe(200);
      const sent = planRepository.replacePlan.mock.calls.at(-1)?.[2];
      expect(sent?.shifts.filter((s) => s.enabled).map((s) => s.shift)).toEqual([only]);
      expect(sent?.exerciseIds).toEqual(ids);
    }
  });

  it('admite exactamente 30 ejercicios en el plan', async () => {
    const { app, planRepository } = setup();
    const response = await authedPut(app, PLAN_PATH, planBody(manyIds(30)));
    expect(response.status).toBe(200);
    expect(planRepository.replacePlan).toHaveBeenCalledTimes(1);
  });

  describe('límite de ejercicios del plan', () => {
    it('más de 30 responde 409 PLAN_LIMIT_REACHED, sin details y sin tocar el repositorio', async () => {
      const { app, planRepository, lines } = setup();
      const response = await authedPut(app, PLAN_PATH, planBody(manyIds(31)));

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        error: {
          code: 'PLAN_LIMIT_REACHED',
          message: 'El plan admite como máximo 30 ejercicios',
        },
      });
      expect(planRepository.replacePlan).not.toHaveBeenCalled();
      // Sin evento de seguridad: ni `plan_limit_reached` ni `validation_failed`.
      expect(lines).toEqual([]);
    });

    it('el máximo es del plan completo: 60 o 120 ejercicios también responden 409', async () => {
      const { app, planRepository } = setup();
      for (const count of [60, 120]) {
        const response = await authedPut(app, PLAN_PATH, planBody(manyIds(count)));
        expect(response.status).toBe(409);
        expect(response.body.error.code).toBe('PLAN_LIMIT_REACHED');
      }
      expect(planRepository.replacePlan).not.toHaveBeenCalled();
    });

    it('el exceso junto a otro problema del cuerpo es un 400 de validación', async () => {
      const { app, planRepository, lines } = setup();
      const response = await authedPut(app, PLAN_PATH, {
        ...planBody(manyIds(31)),
        userId: USER.id,
      });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(planRepository.replacePlan).not.toHaveBeenCalled();
      expect(lines.some((line) => line.includes('validation_failed'))).toBe(true);
    });

    it('el exceso junto a un turno desconocido o un estado inválido es un 400', async () => {
      const { app } = setup();
      const withShifts = (shifts: unknown) => ({ exerciseIds: manyIds(31), shifts });
      const base = planBody().shifts;
      for (const body of [
        withShifts([...base.slice(0, 3), { shift: 'madrugada', enabled: true }]),
        withShifts(base.map((s) => ({ ...s, enabled: 'si' }))),
        withShifts(base.slice(0, 3)),
      ]) {
        const response = await authedPut(app, PLAN_PATH, body);
        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe('VALIDATION_ERROR');
      }
    });
  });

  describe('validación del cuerpo (400)', () => {
    const ids = [EXERCISE_A];
    const base = planBody(ids);
    it.each([
      ['un userId en el cuerpo', { ...base, userId: USER.id }],
      ['un campo desconocido', { ...base, extra: true }],
      ['faltan turnos', { ...base, shifts: base.shifts.slice(0, 3) }],
      ['un turno repetido', { ...base, shifts: [...base.shifts.slice(0, 3), base.shifts[0]] }],
      [
        'un turno desconocido',
        { ...base, shifts: [...base.shifts.slice(0, 3), { shift: 'madrugada', enabled: true }] },
      ],
      [
        'un estado que no es booleano',
        { ...base, shifts: base.shifts.map((s) => ({ ...s, enabled: 'si' })) },
      ],
      [
        'un campo de más en un turno',
        { ...base, shifts: base.shifts.map((s) => ({ ...s, exerciseIds: [] })) },
      ],
      [
        'el formato anterior (ejercicios dentro de cada turno)',
        { shifts: base.shifts.map((s) => ({ ...s, exerciseIds: [EXERCISE_A] })) },
      ],
      ['un ejercicio repetido', planBody([EXERCISE_A, EXERCISE_A])],
      ['un ejercicio que no es UUID', planBody(['no-es-uuid'])],
      ['exerciseIds que no es una lista', { ...base, exerciseIds: EXERCISE_A }],
      ['sin exerciseIds', { shifts: base.shifts }],
      ['sin turnos', { exerciseIds: ids }],
      ['un cuerpo que no es un objeto', []],
      ['un cuerpo vacío', {}],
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
        ...planBody(['valor-secreto-123']),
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
      const response = await authedPut(app, PLAN_PATH, planBody([EXERCISE_A]));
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
      const response = await authedPut(app, PLAN_PATH, planBody([EXERCISE_A]));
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
