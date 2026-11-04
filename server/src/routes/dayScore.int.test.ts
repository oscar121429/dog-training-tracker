import {
  addDaysToCalendarDate,
  calendarDateInMadrid,
  trainingDayResponseSchema,
  trainingDayScoreResponseSchema,
  type TrainingPlanData,
  type TrainingShift,
} from '@dog-training/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createPostgresAuthService } from '../auth/postgresAuthService.js';
import { generateCsrfToken, generateSessionId, hashSessionId } from '../auth/sessionTokens.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { createTrainingLogRepository } from '../trainingLogs/trainingLogRepository.js';
import { createPlanRepository, type PlanRepository } from '../trainingPlan/planRepository.js';

const COOKIE = 'dogapp_sid';
const SHIFT_LIST = ['casa', 'manana', 'tarde', 'noche'] as const;

interface TestUser {
  id: string;
  cookie: string;
  csrf: string;
}

// Pruebas contra PostgreSQL de pruebas (openTestPool exige una base *_test y comprueba
// current_database() antes de escribir). Requiere la migración add-training-shifts aplicada en esa base.
// Las sesiones, mascotas y ejercicios se insertan directamente; el plan se guarda con el repositorio.
describe('puntuación diaria por turno con PostgreSQL de pruebas', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;
  let repository: PlanRepository;

  const today = () => calendarDateInMadrid();

  const createUser = async (email: string): Promise<TestUser> => {
    const created = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, email_verified_at)
       VALUES ($1, 'hash-de-prueba', now()) RETURNING id`,
      [email],
    );
    const id = created.rows[0]?.id ?? '';
    const sessionId = generateSessionId();
    const csrf = generateCsrfToken();
    await pool.query(
      `INSERT INTO sessions (id_hash, user_id, csrf_token, expires_at)
       VALUES ($1, $2, $3, now() + interval '30 days')`,
      [hashSessionId(sessionId), id, csrf],
    );
    return { id, cookie: `${COOKIE}=${sessionId}`, csrf };
  };

  const createPet = async (userId: string, name = 'Luna'): Promise<string> =>
    (
      await pool.query<{ id: string }>(
        'INSERT INTO pets (user_id, name) VALUES ($1, $2) RETURNING id',
        [userId, name],
      )
    ).rows[0]?.id ?? '';

  // Ejercicio personalizado con un nivel (userId) o predefinido (null).
  const createExercise = async (userId: string | null, name: string) => {
    const exercise = await pool.query<{ id: string }>(
      userId === null
        ? `INSERT INTO exercises (slug, category, name, position)
           VALUES ($1, 'obediencia', $2, 1) RETURNING id`
        : `INSERT INTO exercises (user_id, category, name) VALUES ($1, 'obediencia', $2)
           RETURNING id`,
      [userId === null ? name.toLowerCase() : userId, name],
    );
    const exerciseId = exercise.rows[0]?.id ?? '';
    const level = await pool.query<{ id: string }>(
      `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
       VALUES ($1, 'facil', 'Instrucciones', 'Criterio') RETURNING id`,
      [exerciseId],
    );
    return { exerciseId, levelId: level.rows[0]?.id ?? '' };
  };

  // El plan es único y común a los cuatro turnos: `lists` solo agrupa los ejercicios por comodidad y se
  // aplana en una lista sin repetidos (orden casa, mañana, tarde, noche); `disabled` desactiva turnos.
  const plan = (
    lists: Partial<Record<TrainingShift, string[]>> = {},
    disabled: TrainingShift[] = [],
  ): TrainingPlanData => ({
    exerciseIds: [...new Set(SHIFT_LIST.flatMap((shift) => lists[shift] ?? []))],
    shifts: SHIFT_LIST.map((shift) => ({ shift, enabled: !disabled.includes(shift) })),
  });

  const setPlan = async (user: TestUser, petId: string, data: TrainingPlanData) => {
    const result = await repository.replacePlan(user.id, petId, data);
    expect(result.replaced).toBe(true);
  };

  const pathFor = (petId: string, date: string, shift: string, exerciseId: string) =>
    `/api/pets/${petId}/day/${date}/shifts/${shift}/exercises/${exerciseId}`;

  const score = (
    user: TestUser,
    petId: string,
    date: string,
    shift: string,
    exerciseId: string,
    body: unknown,
  ) =>
    request(app)
      .put(pathFor(petId, date, shift, exerciseId))
      .set('Cookie', user.cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', user.csrf)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));

  // Quita la puntuación de un ejercicio en un turno y fecha (DELETE específico de «Entrenar»).
  const unscore = (
    user: TestUser,
    petId: string,
    date: string,
    shift: string,
    exerciseId: string,
  ) =>
    request(app)
      .delete(pathFor(petId, date, shift, exerciseId))
      .set('Cookie', user.cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', user.csrf);

  // Borrado libre del Historial.
  const deleteLog = (user: TestUser, logId: string) =>
    request(app)
      .delete(`/api/training-logs/${logId}`)
      .set('Cookie', user.cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', user.csrf);

  // Registro insertado directamente, con o sin turno y de cualquier fecha; devuelve su id.
  const insertLog = async (
    user: TestUser,
    petId: string,
    exercise: { exerciseId: string; levelId: string },
    options: { shift: TrainingShift | null; date?: string; score?: number },
  ): Promise<string> =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO training_logs
           (user_id, pet_id, exercise_id, level_id, shift, trained_on, score)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7) RETURNING id`,
        [
          user.id,
          petId,
          exercise.exerciseId,
          exercise.levelId,
          options.shift,
          options.date ?? today(),
          options.score ?? 3,
        ],
      )
    ).rows[0]?.id ?? '';

  const logsOf = async (petId: string) =>
    (
      await pool.query<{
        id: string;
        exercise_id: string;
        level_id: string;
        shift: string | null;
        trained_on: string;
        score: number;
        notes: string | null;
      }>(
        `SELECT id, exercise_id, level_id, shift, to_char(trained_on, 'YYYY-MM-DD') AS trained_on,
                score, notes
         FROM training_logs WHERE pet_id = $1 ORDER BY trained_on, shift, created_at`,
        [petId],
      )
    ).rows;

  beforeAll(async () => {
    pool = await openTestPool();
    const authService = await createPostgresAuthService(pool);
    repository = createPlanRepository(pool);
    app = createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService,
        planRepository: repository,
        // Real, para comprobar que el borrado libre del Historial convive con el de «Entrenar».
        trainingLogRepository: createTrainingLogRepository(pool),
      }),
    );
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  // Escenario habitual: Ana con una mascota y un ejercicio predefinido en el plan común.
  // Al ser común, aparece en los cuatro turnos.
  const scenario = async () => {
    const ana = await createUser('ana@example.com');
    const pet = await createPet(ana.id);
    const a = await createExercise(null, 'Sentado');
    await setPlan(ana, pet, plan({ casa: [a.exerciseId] }));
    return { ana, pet, a };
  };

  describe('crear y actualizar', () => {
    it('crea la puntuación con turno y devuelve 200 con { trainingLog }', async () => {
      const { ana, pet, a } = await scenario();
      const response = await score(ana, pet, today(), 'manana', a.exerciseId, {
        levelId: a.levelId,
        score: 3,
        notes: ' Bien ',
      });

      expect(response.status).toBe(200);
      const { trainingLog } = trainingDayScoreResponseSchema.parse(response.body);
      expect(trainingLog).toMatchObject({
        petId: pet,
        exerciseId: a.exerciseId,
        levelId: a.levelId,
        shift: 'manana',
        trainedOn: today(),
        score: 3,
        notes: 'Bien',
      });
      expect(JSON.stringify(response.body)).not.toContain(ana.id);
      expect(await logsOf(pet)).toHaveLength(1);
    });

    it('volver a puntuar actualiza la MISMA fila: sin duplicados y conservando su id y su creación', async () => {
      const { ana, pet, a } = await scenario();
      const first = await score(ana, pet, today(), 'manana', a.exerciseId, {
        levelId: a.levelId,
        score: 1,
        notes: 'Mal',
      });
      const second = await score(ana, pet, today(), 'manana', a.exerciseId, {
        levelId: a.levelId,
        score: 4,
      });

      expect([first.status, second.status]).toEqual([200, 200]);
      expect(second.body.trainingLog.id).toBe(first.body.trainingLog.id);
      expect(second.body.trainingLog.createdAt).toBe(first.body.trainingLog.createdAt);
      const rows = await logsOf(pet);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ score: 4, notes: null });
    });

    it('repetir la misma petición es idempotente', async () => {
      const { ana, pet, a } = await scenario();
      const body = { levelId: a.levelId, score: 2, notes: 'Igual' };
      for (let i = 0; i < 4; i += 1) {
        expect((await score(ana, pet, today(), 'manana', a.exerciseId, body)).status).toBe(200);
      }
      const rows = await logsOf(pet);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ score: 2, notes: 'Igual' });
    });

    it('la puntuación 0 explícita se guarda como cualquier otra, y sin petición no hay ningún registro', async () => {
      const { ana, pet, a } = await scenario();
      expect(await logsOf(pet)).toEqual([]);
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 0 });
      expect((await logsOf(pet))[0]?.score).toBe(0);
    });

    it('se puede cambiar de nivel del mismo ejercicio al volver a puntuar', async () => {
      const { ana, pet, a } = await scenario();
      const other = await pool.query<{ id: string }>(
        `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
         VALUES ($1, 'avanzado', 'I', 'C') RETURNING id`,
        [a.exerciseId],
      );
      const otherLevel = other.rows[0]?.id ?? '';
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 2 });
      const response = await score(ana, pet, today(), 'manana', a.exerciseId, {
        levelId: otherLevel,
        score: 3,
      });
      expect(response.body.trainingLog).toMatchObject({
        levelId: otherLevel,
        difficulty: 'avanzado',
      });
      expect(await logsOf(pet)).toHaveLength(1);
    });
  });

  describe('conservación de otros registros', () => {
    it('el mismo ejercicio en otro turno o fecha, y los registros sin turno, no se tocan', async () => {
      const { ana, pet, a } = await scenario();
      const yesterday = addDaysToCalendarDate(today(), -1);
      // Registro heredado, sin turno, del mismo ejercicio y fecha.
      await pool.query(
        `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, trained_on, score, notes)
         VALUES ($1, $2, $3, $4, $5::date, 2, 'Antiguo')`,
        [ana.id, pet, a.exerciseId, a.levelId, today()],
      );
      await score(ana, pet, yesterday, 'manana', a.exerciseId, { levelId: a.levelId, score: 1 });
      await score(ana, pet, today(), 'tarde', a.exerciseId, { levelId: a.levelId, score: 2 });
      const before = await logsOf(pet);

      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 4 });
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 3 });

      const rows = await logsOf(pet);
      expect(rows).toHaveLength(4);
      const untouched = (shift: string | null, date: string) =>
        rows.find((r) => r.shift === shift && r.trained_on === date);
      expect(untouched(null, today())).toMatchObject({ score: 2, notes: 'Antiguo', shift: null });
      expect(untouched('manana', yesterday)).toMatchObject({ score: 1 });
      expect(untouched('tarde', today())).toMatchObject({ score: 2 });
      expect(untouched('manana', today())).toMatchObject({ score: 3 });
      // Los tres registros ajenos a la fila puntuada son exactamente los de antes.
      for (const row of before) {
        const now = rows.find((r) => r.id === row.id);
        expect(now).toEqual(row);
      }
    });

    it('un registro heredado sin turno nunca recibe uno ni se convierte en puntuación del turno', async () => {
      const { ana, pet, a } = await scenario();
      await pool.query(
        `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, trained_on, score)
         VALUES ($1, $2, $3, $4, $5::date, 1)`,
        [ana.id, pet, a.exerciseId, a.levelId, today()],
      );
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 4 });

      const rows = await logsOf(pet);
      expect(rows.filter((r) => r.shift === null)).toHaveLength(1);
      expect(rows.find((r) => r.shift === null)?.score).toBe(1);
      expect(rows.filter((r) => r.shift === 'manana')).toHaveLength(1);
    });

    it('la vista diaria refleja la puntuación y mantiene los registros sin turno aparte', async () => {
      const { ana, pet, a } = await scenario();
      await pool.query(
        `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, trained_on, score)
         VALUES ($1, $2, $3, $4, $5::date, 1)`,
        [ana.id, pet, a.exerciseId, a.levelId, today()],
      );
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 4 });

      const day = trainingDayResponseSchema.parse(
        (await request(app).get(`/api/pets/${pet}/day?date=${today()}`).set('Cookie', ana.cookie))
          .body,
      ).day;
      const morning = day.shifts.find((s) => s.shift === 'manana');
      const afternoon = day.shifts.find((s) => s.shift === 'tarde');
      expect(morning?.entries[0]?.log?.score).toBe(4);
      expect(afternoon?.entries[0]?.log).toBeNull();
      expect(morning?.entries[0]?.suggestedLevelId).toBe(a.levelId);
      expect(day.legacyLogs).toHaveLength(1);
    });
  });

  describe('reglas de plan y turno (409)', () => {
    it('un ejercicio del plan común se puede puntuar en los cuatro turnos, cada uno con su propia fila', async () => {
      const { ana, pet, a } = await scenario();
      for (const [index, shift] of SHIFT_LIST.entries()) {
        const response = await score(ana, pet, today(), shift, a.exerciseId, {
          levelId: a.levelId,
          score: index,
        });
        expect(response.status).toBe(200);
        expect(response.body.trainingLog.shift).toBe(shift);
      }
      const rows = await logsOf(pet);
      expect(rows.map((r) => [r.shift, r.score]).sort()).toEqual([
        ['casa', 0],
        ['manana', 1],
        ['noche', 3],
        ['tarde', 2],
      ]);
      expect(new Set(rows.map((r) => r.id)).size).toBe(4);
    });

    it('un ejercicio que no está en el plan común es 409 EXERCISE_NOT_IN_PLAN en cualquier turno y no escribe', async () => {
      const { ana, pet } = await scenario();
      const other = await createExercise(null, 'Fuera');
      for (const shift of SHIFT_LIST) {
        const response = await score(ana, pet, today(), shift, other.exerciseId, {
          levelId: other.levelId,
          score: 3,
        });
        expect(response.status).toBe(409);
        expect(response.body.error.code).toBe('EXERCISE_NOT_IN_PLAN');
      }
      expect(await logsOf(pet)).toEqual([]);
    });

    it('un ejercicio que existe pero no está en ningún plan es 409', async () => {
      const { ana, pet } = await scenario();
      const b = await createExercise(ana.id, 'Propio');
      const response = await score(ana, pet, today(), 'manana', b.exerciseId, {
        levelId: b.levelId,
        score: 3,
      });
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('EXERCISE_NOT_IN_PLAN');
    });

    it('un turno desactivado es 409 SHIFT_DISABLED aunque conserve su lista y su historial', async () => {
      const { ana, pet, a } = await scenario();
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 2 });
      await setPlan(ana, pet, plan({ manana: [a.exerciseId], tarde: [a.exerciseId] }, ['manana']));

      const response = await score(ana, pet, today(), 'manana', a.exerciseId, {
        levelId: a.levelId,
        score: 4,
      });
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('SHIFT_DISABLED');
      const rows = await logsOf(pet);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.score).toBe(2);
      // Los demás turnos siguen funcionando.
      expect(
        (await score(ana, pet, today(), 'tarde', a.exerciseId, { levelId: a.levelId, score: 4 }))
          .status,
      ).toBe(200);
    });

    it('un turno desactivado se informa antes que un ejercicio fuera del plan', async () => {
      const { ana, pet, a } = await scenario();
      const outside = await createExercise(null, 'Fuera');
      await setPlan(ana, pet, plan({ casa: [a.exerciseId] }, ['noche']));
      const response = await score(ana, pet, today(), 'noche', outside.exerciseId, {
        levelId: outside.levelId,
        score: 3,
      });
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('SHIFT_DISABLED');
    });

    it('desactivar un turno no cambia sus ejercicios ni las puntuaciones de los demás turnos', async () => {
      const { ana, pet, a } = await scenario();
      for (const [index, shift] of SHIFT_LIST.entries()) {
        await score(ana, pet, today(), shift, a.exerciseId, { levelId: a.levelId, score: index });
      }
      const before = await logsOf(pet);
      await setPlan(ana, pet, plan({ casa: [a.exerciseId] }, ['tarde']));

      expect(await logsOf(pet)).toEqual(before);
      const day = trainingDayResponseSchema.parse(
        (await request(app).get(`/api/pets/${pet}/day?date=${today()}`).set('Cookie', ana.cookie))
          .body,
      ).day;
      expect(day.shifts.map((s) => [s.shift, s.enabled, s.entries.length])).toEqual([
        ['casa', true, 1],
        ['manana', true, 1],
        ['tarde', false, 1],
        ['noche', true, 1],
      ]);
      // Los demás turnos se siguen puntuando y el desactivado no.
      const open = await score(ana, pet, today(), 'noche', a.exerciseId, {
        levelId: a.levelId,
        score: 4,
      });
      const closed = await score(ana, pet, today(), 'tarde', a.exerciseId, {
        levelId: a.levelId,
        score: 4,
      });
      expect([open.status, closed.status]).toEqual([200, 409]);
      const rows = await logsOf(pet);
      expect(rows.find((r) => r.shift === 'tarde')?.score).toBe(2);
      expect(rows.find((r) => r.shift === 'noche')?.score).toBe(4);
    });

    it('un ejercicio retirado del plan ya no se puede puntuar, pero su registro se conserva', async () => {
      const { ana, pet, a } = await scenario();
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 2 });
      await setPlan(ana, pet, plan());
      const response = await score(ana, pet, today(), 'manana', a.exerciseId, {
        levelId: a.levelId,
        score: 4,
      });
      expect(response.status).toBe(409);
      expect((await logsOf(pet))[0]?.score).toBe(2);
    });
  });

  describe('nivel, ejercicio y mascota (400/404)', () => {
    it('un nivel de otro ejercicio es 400 sobre levelId y no escribe', async () => {
      const { ana, pet, a } = await scenario();
      const other = await createExercise(null, 'Quieto');
      const response = await score(ana, pet, today(), 'manana', a.exerciseId, {
        levelId: other.levelId,
        score: 3,
      });
      expect(response.status).toBe(400);
      expect(response.body.error.details).toEqual([
        { path: 'levelId', message: 'El nivel debe ser del ejercicio indicado' },
      ]);
      expect(await logsOf(pet)).toEqual([]);
    });

    it('un nivel inexistente o privado de otra persona es 404', async () => {
      const { ana, pet, a } = await scenario();
      const bea = await createUser('bea@example.com');
      const secret = await createExercise(bea.id, 'Secreto');
      for (const levelId of [secret.levelId, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10']) {
        const response = await score(ana, pet, today(), 'manana', a.exerciseId, {
          levelId,
          score: 3,
        });
        expect(response.status).toBe(404);
        expect(response.body.error.message).toBe('Nivel no encontrado');
      }
      expect(await logsOf(pet)).toEqual([]);
    });

    it('un ejercicio inexistente o privado de otra persona es 404', async () => {
      const { ana, pet, a } = await scenario();
      const bea = await createUser('bea@example.com');
      const secret = await createExercise(bea.id, 'Secreto');
      for (const exerciseId of [secret.exerciseId, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10']) {
        const response = await score(ana, pet, today(), 'manana', exerciseId, {
          levelId: a.levelId,
          score: 3,
        });
        expect(response.status).toBe(404);
        expect(response.body.error.message).toBe('Ejercicio no encontrado');
      }
    });

    it('una mascota ajena o inexistente es 404 y no escribe nada', async () => {
      const { ana, pet, a } = await scenario();
      const bea = await createUser('bea@example.com');
      const body = { levelId: a.levelId, score: 3 };

      const foreign = await score(bea, pet, today(), 'manana', a.exerciseId, body);
      const missing = await score(
        ana,
        '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10',
        today(),
        'manana',
        a.exerciseId,
        body,
      );
      expect([foreign.status, missing.status]).toEqual([404, 404]);
      expect(foreign.body).toEqual(missing.body);
      expect(await logsOf(pet)).toEqual([]);
    });

    it('el usuario sale de la sesión: no hay forma de puntuar la mascota de otra persona', async () => {
      const { ana, pet, a } = await scenario();
      const bea = await createUser('bea@example.com');
      const response = await request(app)
        .put(pathFor(pet, today(), 'manana', a.exerciseId))
        .set('Cookie', bea.cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('X-CSRF-Token', bea.csrf)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ levelId: a.levelId, score: 3, userId: ana.id }));
      expect(response.status).toBe(400);
      expect(await logsOf(pet)).toEqual([]);
    });

    it('sin sesión es 401 y sin CSRF es 403', async () => {
      const { ana, pet, a } = await scenario();
      const url = pathFor(pet, today(), 'manana', a.exerciseId);
      expect((await request(app).put(url).set('Origin', TEST_APP_ORIGIN)).status).toBe(401);
      const noCsrf = await request(app)
        .put(url)
        .set('Cookie', ana.cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ levelId: a.levelId, score: 3 }));
      expect(noCsrf.status).toBe(403);
      expect(await logsOf(pet)).toEqual([]);
    });
  });

  describe('fechas (Europe/Madrid)', () => {
    it('admite hoy y hace 30 días y guarda exactamente ese día', async () => {
      const { ana, pet, a } = await scenario();
      const oldest = addDaysToCalendarDate(today(), -30);
      for (const date of [today(), oldest]) {
        const response = await score(ana, pet, date, 'manana', a.exerciseId, {
          levelId: a.levelId,
          score: 3,
        });
        expect(response.status).toBe(200);
        expect(response.body.trainingLog.trainedOn).toBe(date);
      }
      expect((await logsOf(pet)).map((r) => r.trained_on)).toEqual([oldest, today()]);
    });

    it('rechaza hace 31 días y mañana con 400 y no escribe', async () => {
      const { ana, pet, a } = await scenario();
      for (const date of [addDaysToCalendarDate(today(), -31), addDaysToCalendarDate(today(), 1)]) {
        const response = await score(ana, pet, date, 'manana', a.exerciseId, {
          levelId: a.levelId,
          score: 3,
        });
        expect(response.status).toBe(400);
        expect(response.body.error.details[0].path).toBe('date');
      }
      expect(await logsOf(pet)).toEqual([]);
    });
  });

  describe('concurrencia', () => {
    it('peticiones simultáneas a la misma celda dejan una sola fila', async () => {
      const { ana, pet, a } = await scenario();
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          repository.scoreExercise(ana.id, pet, today(), 'manana', a.exerciseId, {
            levelId: a.levelId,
            score: i % 5,
            notes: null,
          }),
        ),
      );
      expect(results.every((r) => r.scored)).toBe(true);
      const ids = new Set(results.map((r) => (r.scored ? r.trainingLog.id : '')));
      expect(ids.size).toBe(1);
      expect(await logsOf(pet)).toHaveLength(1);
    });

    // Simula la parte de replacePlan que importa: toma el FOR UPDATE de la mascota, cambia el plan y no
    // confirma todavía. La puntuación debe esperar y, al confirmarse, ver el plan definitivo.
    const withPlanChange = async (
      userId: string,
      petId: string,
      change: (client: pg.PoolClient) => Promise<void>,
      attempt: () => ReturnType<PlanRepository['scoreExercise']>,
    ) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT 1 FROM pets WHERE id = $2 AND user_id = $1 FOR UPDATE', [
          userId,
          petId,
        ]);
        await change(client);
        let settled = false;
        const pending = attempt().finally(() => {
          settled = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(settled).toBe(false);
        await client.query('COMMIT');
        return await pending;
      } finally {
        client.release();
      }
    };

    it('una puntuación que espera a un cambio de plan respeta el plan definitivo: ejercicio retirado', async () => {
      const { ana, pet, a } = await scenario();
      const result = await withPlanChange(
        ana.id,
        pet,
        async (client) => {
          await client.query('DELETE FROM pet_plan_items WHERE pet_id = $1', [pet]);
        },
        () =>
          repository.scoreExercise(ana.id, pet, today(), 'manana', a.exerciseId, {
            levelId: a.levelId,
            score: 3,
            notes: null,
          }),
      );
      expect(result).toEqual({ scored: false, reason: 'exercise_not_in_plan' });
      expect(await logsOf(pet)).toEqual([]);
    });

    it('una puntuación que espera a un cambio de plan respeta el plan definitivo: turno desactivado', async () => {
      const { ana, pet, a } = await scenario();
      const result = await withPlanChange(
        ana.id,
        pet,
        async (client) => {
          await client.query(
            `INSERT INTO pet_training_shifts (pet_id, user_id, shift, enabled)
             VALUES ($1, $2, 'manana', false)
             ON CONFLICT (pet_id, shift) DO UPDATE SET enabled = false`,
            [pet, ana.id],
          );
        },
        () =>
          repository.scoreExercise(ana.id, pet, today(), 'manana', a.exerciseId, {
            levelId: a.levelId,
            score: 3,
            notes: null,
          }),
      );
      expect(result).toEqual({ scored: false, reason: 'shift_disabled' });
      expect(await logsOf(pet)).toEqual([]);
    });

    it('una puntuación que espera a un cambio de plan que mantiene el ejercicio se guarda', async () => {
      const { ana, pet, a } = await scenario();
      const b = await createExercise(null, 'Quieto');
      const result = await withPlanChange(
        ana.id,
        pet,
        async (client) => {
          await client.query('UPDATE pet_plan_items SET position = 1 WHERE pet_id = $1', [pet]);
          await client.query(
            `INSERT INTO pet_plan_items (user_id, pet_id, exercise_id, position)
             VALUES ($1, $2, $3, 0)`,
            [ana.id, pet, b.exerciseId],
          );
        },
        () =>
          repository.scoreExercise(ana.id, pet, today(), 'manana', a.exerciseId, {
            levelId: a.levelId,
            score: 3,
            notes: null,
          }),
      );
      expect(result.scored).toBe(true);
      expect(await logsOf(pet)).toHaveLength(1);
    });

    it('un cambio de plan real y puntuaciones simultáneas terminan en un estado coherente', async () => {
      for (let round = 0; round < 5; round += 1) {
        const { ana, pet, a } = await scenario();
        const [results] = await Promise.all([
          Promise.all(
            Array.from({ length: 6 }, (_, i) =>
              repository.scoreExercise(ana.id, pet, today(), 'manana', a.exerciseId, {
                levelId: a.levelId,
                score: i % 5,
                notes: null,
              }),
            ),
          ),
          // Retira el ejercicio del plan mientras se puntúa.
          repository.replacePlan(ana.id, pet, plan()),
        ]);

        // Cada resultado es «se guardó antes del cambio» o «ya no está en el plan»; nunca otra cosa.
        for (const result of results) {
          expect(result.scored || result.reason === 'exercise_not_in_plan').toBe(true);
        }
        const rows = await logsOf(pet);
        expect(rows.length).toBeLessThanOrEqual(1);
        expect(rows.length === 1).toBe(results.some((r) => r.scored));
        // Las que llegaron tras el cambio no pueden haberse guardado: una vez rechazada una, todas las
        // posteriores en orden de bloqueo también, así que nunca hay duplicados.
        const ids = new Set(results.flatMap((r) => (r.scored ? [r.trainingLog.id] : [])));
        expect(ids.size).toBeLessThanOrEqual(1);
        await resetTestDatabase(pool);
      }
    });
  });

  // DELETE .../shifts/:shift/exercises/:exerciseId: quita la puntuación de UNA celda con las mismas
  // reglas que el PUT. El borrado libre del Historial (DELETE /api/training-logs/:id) es otra operación.
  describe('quitar una puntuación (DELETE específico de «Entrenar»)', () => {
    const daysAgo = (days: number) => addDaysToCalendarDate(today(), -days);

    it('elimina la puntuación propia del turno y fecha indicados con 204 sin cuerpo', async () => {
      const { ana, pet, a } = await scenario();
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 3 });

      const response = await unscore(ana, pet, today(), 'manana', a.exerciseId);
      expect(response.status).toBe(204);
      expect(response.text).toBe('');
      expect(await logsOf(pet)).toEqual([]);

      const day = trainingDayResponseSchema.parse(
        (await request(app).get(`/api/pets/${pet}/day?date=${today()}`).set('Cookie', ana.cookie))
          .body,
      ).day;
      // Sin registro no hay puntuación: nunca un cero implícito.
      expect(day.shifts.find((s) => s.shift === 'manana')?.entries[0]?.log).toBeNull();
    });

    it('no elimina las puntuaciones de otros turnos', async () => {
      const { ana, pet, a } = await scenario();
      for (const [index, shift] of SHIFT_LIST.entries()) {
        await score(ana, pet, today(), shift, a.exerciseId, { levelId: a.levelId, score: index });
      }
      const before = await logsOf(pet);

      expect((await unscore(ana, pet, today(), 'tarde', a.exerciseId)).status).toBe(204);
      expect(await logsOf(pet)).toEqual(before.filter((row) => row.shift !== 'tarde'));
    });

    it('no elimina los registros históricos sin turno; sin puntuación del turno responde 404', async () => {
      const { ana, pet, a } = await scenario();
      const legacy = await insertLog(ana, pet, a, { shift: null, score: 1 });
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 4 });
      const legacyBefore = (await logsOf(pet)).filter((row) => row.shift === null);

      expect((await unscore(ana, pet, today(), 'manana', a.exerciseId)).status).toBe(204);
      expect((await logsOf(pet)).filter((row) => row.shift === null)).toEqual(legacyBefore);

      // El registro sin turno no se confunde con la puntuación del turno: no hay nada que quitar.
      const again = await unscore(ana, pet, today(), 'manana', a.exerciseId);
      expect(again.status).toBe(404);
      expect(again.body.error).toEqual({ code: 'NOT_FOUND', message: 'Puntuación no encontrada' });
      expect((await logsOf(pet)).map((row) => row.id)).toEqual([legacy]);
    });

    it('no elimina puntuaciones de otra fecha ni de otro ejercicio', async () => {
      const { ana, pet, a } = await scenario();
      const b = await createExercise(null, 'Quieto');
      await setPlan(ana, pet, plan({ casa: [a.exerciseId, b.exerciseId] }));
      await score(ana, pet, daysAgo(1), 'manana', a.exerciseId, { levelId: a.levelId, score: 1 });
      await score(ana, pet, today(), 'manana', b.exerciseId, { levelId: b.levelId, score: 2 });
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 3 });
      const before = await logsOf(pet);

      expect((await unscore(ana, pet, today(), 'manana', a.exerciseId)).status).toBe(204);
      const after = await logsOf(pet);
      expect(after).toHaveLength(2);
      expect(after).toEqual(
        before.filter((row) => !(row.exercise_id === a.exerciseId && row.trained_on === today())),
      );
    });

    it('un turno desactivado es 409 SHIFT_DISABLED y conserva la puntuación; los demás turnos se pueden quitar', async () => {
      const { ana, pet, a } = await scenario();
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 2 });
      await score(ana, pet, today(), 'tarde', a.exerciseId, { levelId: a.levelId, score: 3 });
      await setPlan(ana, pet, plan({ casa: [a.exerciseId] }, ['manana']));
      const before = await logsOf(pet);

      const closed = await unscore(ana, pet, today(), 'manana', a.exerciseId);
      expect(closed.status).toBe(409);
      expect(closed.body.error.code).toBe('SHIFT_DISABLED');
      expect(await logsOf(pet)).toEqual(before);

      expect((await unscore(ana, pet, today(), 'tarde', a.exerciseId)).status).toBe(204);
      expect((await logsOf(pet)).map((row) => row.shift)).toEqual(['manana']);
    });

    it('un ejercicio que ya no está en el plan es 409 EXERCISE_NOT_IN_PLAN y conserva su registro', async () => {
      const { ana, pet, a } = await scenario();
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 2 });
      await setPlan(ana, pet, plan());
      const before = await logsOf(pet);

      const response = await unscore(ana, pet, today(), 'manana', a.exerciseId);
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('EXERCISE_NOT_IN_PLAN');
      expect(await logsOf(pet)).toEqual(before);
    });

    it('un turno desactivado se informa antes que un ejercicio fuera del plan', async () => {
      const { ana, pet, a } = await scenario();
      const outside = await createExercise(null, 'Fuera');
      await setPlan(ana, pet, plan({ casa: [a.exerciseId] }, ['noche']));
      const response = await unscore(ana, pet, today(), 'noche', outside.exerciseId);
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('SHIFT_DISABLED');
    });

    it('si no existe la puntuación responde 404 «Puntuación no encontrada» y no borra nada', async () => {
      const { ana, pet, a } = await scenario();
      const other = await insertLog(ana, pet, a, { shift: 'tarde' });

      const response = await unscore(ana, pet, today(), 'manana', a.exerciseId);
      expect(response.status).toBe(404);
      expect(response.body.error).toEqual({
        code: 'NOT_FOUND',
        message: 'Puntuación no encontrada',
      });
      expect((await logsOf(pet)).map((row) => row.id)).toEqual([other]);
    });

    it('repetir la petición tras quitarla da 404 la segunda vez', async () => {
      const { ana, pet, a } = await scenario();
      await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 3 });
      const statuses = [
        (await unscore(ana, pet, today(), 'manana', a.exerciseId)).status,
        (await unscore(ana, pet, today(), 'manana', a.exerciseId)).status,
      ];
      expect(statuses).toEqual([204, 404]);
    });

    describe('aislamiento entre personas', () => {
      it('los registros de otra persona permanecen intactos, también con el mismo ejercicio, fecha y turno', async () => {
        const { ana, pet, a } = await scenario();
        const bea = await createUser('bea@example.com');
        const beaPet = await createPet(bea.id, 'De Bea');
        await setPlan(bea, beaPet, plan({ casa: [a.exerciseId] }));
        await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 1 });
        await score(bea, beaPet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 4 });
        await insertLog(bea, beaPet, a, { shift: null, score: 2 });
        const beaBefore = await logsOf(beaPet);

        expect((await unscore(ana, pet, today(), 'manana', a.exerciseId)).status).toBe(204);
        expect(await logsOf(pet)).toEqual([]);
        expect(await logsOf(beaPet)).toEqual(beaBefore);
      });

      it('una mascota ajena o inexistente es 404 «Mascota no encontrada» y no borra nada', async () => {
        const { ana, pet, a } = await scenario();
        const bea = await createUser('bea@example.com');
        await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 3 });
        const before = await logsOf(pet);

        for (const petId of [pet, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10']) {
          const user = petId === pet ? bea : ana;
          const response = await unscore(user, petId, today(), 'manana', a.exerciseId);
          expect(response.status).toBe(404);
          expect(response.body.error.message).toBe('Mascota no encontrada');
        }
        expect(await logsOf(pet)).toEqual(before);
      });

      it('un ejercicio privado de otra persona o inexistente es 404 «Ejercicio no encontrado»', async () => {
        const { ana, pet, a } = await scenario();
        const bea = await createUser('bea@example.com');
        const secret = await createExercise(bea.id, 'Secreto');
        await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 3 });
        const before = await logsOf(pet);

        for (const exerciseId of [secret.exerciseId, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10']) {
          const response = await unscore(ana, pet, today(), 'manana', exerciseId);
          expect(response.status).toBe(404);
          expect(response.body.error.message).toBe('Ejercicio no encontrado');
        }
        expect(await logsOf(pet)).toEqual(before);
      });
    });

    describe('protecciones y fechas', () => {
      it('sin sesión es 401 y sin token CSRF es 403, y no borran nada', async () => {
        const { ana, pet, a } = await scenario();
        await score(ana, pet, today(), 'manana', a.exerciseId, { levelId: a.levelId, score: 3 });
        const before = await logsOf(pet);
        const path = pathFor(pet, today(), 'manana', a.exerciseId);

        const anonymous = await request(app).delete(path).set('Origin', TEST_APP_ORIGIN);
        const noCsrf = await request(app)
          .delete(path)
          .set('Cookie', ana.cookie)
          .set('Origin', TEST_APP_ORIGIN);
        expect([anonymous.status, noCsrf.status]).toEqual([401, 403]);
        expect(await logsOf(pet)).toEqual(before);
      });

      it('admite hoy y hace 30 días y quita exactamente ese día', async () => {
        const { ana, pet, a } = await scenario();
        for (const date of [today(), daysAgo(30)]) {
          await score(ana, pet, date, 'manana', a.exerciseId, { levelId: a.levelId, score: 3 });
        }
        for (const date of [today(), daysAgo(30)]) {
          expect((await unscore(ana, pet, date, 'manana', a.exerciseId)).status).toBe(204);
        }
        expect(await logsOf(pet)).toEqual([]);
      });

      it('rechaza hace 31 días y mañana con 400 y conserva el registro', async () => {
        const { ana, pet, a } = await scenario();
        const tooOld = await insertLog(ana, pet, a, { shift: 'manana', date: daysAgo(31) });
        const before = await logsOf(pet);

        for (const date of [daysAgo(31), addDaysToCalendarDate(today(), 1)]) {
          const response = await unscore(ana, pet, date, 'manana', a.exerciseId);
          expect(response.status).toBe(400);
          expect(response.body.error.details[0].path).toBe('date');
        }
        expect(await logsOf(pet)).toEqual(before);
        expect((await logsOf(pet)).map((row) => row.id)).toContain(tooOld);
      });
    });

    // El Historial conserva su borrado libre: no aplica las reglas de «Entrenar».
    describe('el borrado general del Historial (DELETE /api/training-logs/:id)', () => {
      it('sigue eliminando cualquier registro propio, sea cual sea su fecha, turno o presencia en el plan', async () => {
        const { ana, pet, a } = await scenario();
        const retired = await createExercise(ana.id, 'Retirado'); // nunca estuvo en el plan
        await setPlan(ana, pet, plan({ casa: [a.exerciseId] }, ['noche']));
        const tooOld = await insertLog(ana, pet, a, { shift: 'manana', date: daysAgo(45) });
        const disabledShift = await insertLog(ana, pet, a, { shift: 'noche' });
        const notInPlan = await insertLog(ana, pet, retired, { shift: 'manana' });
        const legacy = await insertLog(ana, pet, a, { shift: null, date: daysAgo(400) });

        // El endpoint de «Entrenar» rechaza esos mismos casos...
        expect((await unscore(ana, pet, daysAgo(45), 'manana', a.exerciseId)).status).toBe(400);
        expect((await unscore(ana, pet, today(), 'noche', a.exerciseId)).status).toBe(409);
        expect((await unscore(ana, pet, today(), 'manana', retired.exerciseId)).status).toBe(409);
        expect(await logsOf(pet)).toHaveLength(4);

        // ...y el del Historial los elimina todos.
        for (const id of [tooOld, disabledShift, notInPlan, legacy]) {
          const response = await deleteLog(ana, id);
          expect(response.status).toBe(204);
          expect(response.text).toBe('');
        }
        expect(await logsOf(pet)).toEqual([]);
      });

      it('sigue sin eliminar los registros de otra persona (404) ni los inexistentes', async () => {
        const { ana, pet, a } = await scenario();
        const bea = await createUser('bea@example.com');
        const beaPet = await createPet(bea.id, 'De Bea');
        const foreign = await insertLog(bea, beaPet, a, { shift: 'manana' });
        const mine = await insertLog(ana, pet, a, { shift: 'manana' });

        const response = await deleteLog(ana, foreign);
        expect(response.status).toBe(404);
        expect((await deleteLog(ana, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10')).status).toBe(404);
        expect((await logsOf(beaPet)).map((row) => row.id)).toEqual([foreign]);
        expect((await logsOf(pet)).map((row) => row.id)).toEqual([mine]);
      });
    });
  });
});
