import {
  trainingDateRange,
  trainingLogListResponseSchema,
  trainingLogResponseSchema,
} from '@dog-training/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createPostgresAuthService } from '../auth/postgresAuthService.js';
import { generateCsrfToken, generateSessionId, hashSessionId } from '../auth/sessionTokens.js';
import { createExerciseRepository } from '../exercises/exerciseRepository.js';
import { createPetRepository } from '../pets/petRepository.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { createTrainingLogRepository } from '../trainingLogs/trainingLogRepository.js';

const COOKIE = 'dogapp_sid';
const { min: MIN_DATE, max: TODAY } = trainingDateRange();

interface TestUser {
  id: string;
  cookie: string;
  csrf: string;
}

// Pruebas contra PostgreSQL de pruebas (openTestPool exige una base *_test y comprueba
// current_database() antes de escribir). Requieren la migración create-training-logs aplicada en esa
// base: `npm run test:int` la aplica al arrancar (globalSetup), así que NO deben ejecutarse hasta que
// la migración esté autorizada. Las sesiones de autenticación se insertan directamente.
describe('sesiones de entrenamiento con PostgreSQL de pruebas', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;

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

  const createPet = async (user: TestUser, name = 'Luna'): Promise<string> =>
    (
      await pool.query<{ id: string }>(
        'INSERT INTO pets (user_id, name) VALUES ($1, $2) RETURNING id',
        [user.id, name],
      )
    ).rows[0]?.id ?? '';

  // Ejercicio personalizado con los niveles indicados; devuelve su id y el id de cada nivel.
  const createExercise = async (user: TestUser, difficulties = ['facil', 'intermedio']) => {
    const exercise = await pool.query<{ id: string }>(
      `INSERT INTO exercises (user_id, category, name) VALUES ($1, 'obediencia', 'Propio') RETURNING id`,
      [user.id],
    );
    const exerciseId = exercise.rows[0]?.id ?? '';
    const levels: Record<string, string> = {};
    for (const difficulty of difficulties) {
      const level = await pool.query<{ id: string }>(
        `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
         VALUES ($1, $2, 'Instrucciones', 'Criterio') RETURNING id`,
        [exerciseId, difficulty],
      );
      levels[difficulty] = level.rows[0]?.id ?? '';
    }
    return { exerciseId, levels };
  };

  // Un nivel de un ejercicio PREDEFINIDO (user_id NULL). Se crea aquí porque resetTestDatabase vacía
  // todas las tablas entre pruebas, incluido el catálogo que carga la migración de ejercicios.
  const globalLevel = async (): Promise<{ exerciseId: string; levelId: string }> => {
    const exercise = await pool.query<{ id: string }>(
      `INSERT INTO exercises (slug, category, name, position)
       VALUES ('sentado', 'obediencia', 'Sentado', 1)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    );
    const exerciseId = exercise.rows[0]?.id ?? '';
    const level = await pool.query<{ id: string }>(
      `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
       VALUES ($1, 'facil', 'Instrucciones', 'Criterio')
       ON CONFLICT (exercise_id, difficulty) DO UPDATE SET instructions = EXCLUDED.instructions
       RETURNING id`,
      [exerciseId],
    );
    return { exerciseId, levelId: level.rows[0]?.id ?? '' };
  };

  const get = (user: TestUser, path: string) => request(app).get(path).set('Cookie', user.cookie);
  const send = (
    user: TestUser,
    method: 'post' | 'put' | 'delete',
    path: string,
    body?: unknown,
  ) => {
    const req = request(app)
      [method](path)
      .set('Cookie', user.cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', user.csrf);
    return body === undefined
      ? req
      : req.set('Content-Type', 'application/json').send(JSON.stringify(body));
  };
  const count = async (where = 'TRUE', values: unknown[] = []) =>
    (
      await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM training_logs WHERE ${where}`,
        values,
      )
    ).rows[0]?.n ?? 0;
  const body = (petId: string, levelId: string, overrides: Record<string, unknown> = {}) => ({
    petId,
    levelId,
    trainedOn: TODAY,
    score: 3,
    ...overrides,
  });

  beforeAll(async () => {
    pool = await openTestPool();
    const authService = await createPostgresAuthService(pool);
    app = createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService,
        petRepository: createPetRepository(pool),
        exerciseRepository: createExerciseRepository(pool),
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

  describe('CRUD', () => {
    it('crea, consulta, edita y elimina una sesión con un ejercicio predefinido', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { exerciseId, levelId } = await globalLevel();

      const created = await send(ana, 'post', '/api/training-logs', {
        ...body(pet, levelId, { score: 0, notes: ' Primera ' }),
      });
      expect(created.status).toBe(201);
      const log = trainingLogResponseSchema.parse(created.body).trainingLog;
      expect(log).toMatchObject({
        petId: pet,
        petName: 'Luna',
        exerciseId,
        exerciseName: 'Sentado',
        levelId,
        difficulty: 'facil',
        trainedOn: TODAY,
        score: 0,
        notes: 'Primera',
      });
      expect(JSON.stringify(created.body)).not.toContain(ana.id);

      expect((await get(ana, `/api/training-logs/${log.id}`)).body.trainingLog.id).toBe(log.id);

      const updated = await send(ana, 'put', `/api/training-logs/${log.id}`, {
        ...body(pet, levelId, { score: 4, trainedOn: MIN_DATE, notes: '' }),
      });
      expect(updated.status).toBe(200);
      expect(updated.body.trainingLog).toMatchObject({
        score: 4,
        trainedOn: MIN_DATE,
        notes: null,
      });

      expect((await send(ana, 'delete', `/api/training-logs/${log.id}`)).status).toBe(204);
      expect(await count()).toBe(0);
      expect((await get(ana, `/api/training-logs/${log.id}`)).status).toBe(404);
    });

    it('permite varias sesiones de la misma mascota, nivel y fecha, y borrar una no afecta a las demás', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { levelId } = await globalLevel();
      const ids: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const response = await send(ana, 'post', '/api/training-logs', body(pet, levelId));
        expect(response.status).toBe(201);
        ids.push(response.body.trainingLog.id);
      }
      expect(new Set(ids).size).toBe(3);
      expect((await send(ana, 'delete', `/api/training-logs/${ids[0]}`)).status).toBe(204);
      expect(await count('user_id = $1', [ana.id])).toBe(2);
    });

    it('respeta el intervalo de fechas en el servidor al crear y al editar', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { levelId } = await globalLevel();
      const created = await send(ana, 'post', '/api/training-logs', body(pet, levelId));
      const id = created.body.trainingLog.id;

      for (const trainedOn of ['2999-01-01', '2000-01-01', '2026-02-30']) {
        expect(
          (await send(ana, 'post', '/api/training-logs', body(pet, levelId, { trainedOn }))).status,
        ).toBe(400);
        expect(
          (await send(ana, 'put', `/api/training-logs/${id}`, body(pet, levelId, { trainedOn })))
            .status,
        ).toBe(400);
      }
      expect(await count()).toBe(1);
    });

    it('una sesión de más de 30 días se edita sin cambiar la fecha, pero no se puede mover a otra antigua', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { exerciseId, levelId } = await globalLevel();
      const old = await pool.query<{ id: string }>(
        `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, trained_on, score)
         VALUES ($1, $2, $3, $4, '2020-05-01', 2) RETURNING id`,
        [ana.id, pet, exerciseId, levelId],
      );
      const path = `/api/training-logs/${old.rows[0]?.id}`;

      const edited = await send(
        ana,
        'put',
        path,
        body(pet, levelId, { trainedOn: '2020-05-01', score: 4, notes: 'Corregida' }),
      );
      expect(edited.status).toBe(200);
      expect(edited.body.trainingLog).toMatchObject({
        trainedOn: '2020-05-01',
        score: 4,
        notes: 'Corregida',
      });

      for (const trainedOn of ['2020-05-02', '2999-01-01']) {
        expect((await send(ana, 'put', path, body(pet, levelId, { trainedOn }))).status).toBe(400);
      }
      const moved = await send(ana, 'put', path, body(pet, levelId, { trainedOn: TODAY }));
      expect(moved.status).toBe(200);
      expect(moved.body.trainingLog.trainedOn).toBe(TODAY);
    });

    it('rechaza puntuaciones y observaciones fuera de rango, y la base de datos lo refuerza', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { exerciseId, levelId } = await globalLevel();
      for (const override of [
        { score: 5 },
        { score: -1 },
        { score: 1.5 },
        { notes: 'a'.repeat(1001) },
      ]) {
        expect(
          (await send(ana, 'post', '/api/training-logs', body(pet, levelId, override))).status,
        ).toBe(400);
      }
      await expect(
        pool.query(
          `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, trained_on, score)
           VALUES ($1, $2, $3, $4, $5, 5)`,
          [ana.id, pet, exerciseId, levelId, TODAY],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    });
  });

  describe('aislamiento entre usuarios', () => {
    it('Ana no puede crear una sesión para una mascota de Bruno', async () => {
      const ana = await createUser('ana@example.com');
      const bruno = await createUser('bruno@example.com');
      const brunoPet = await createPet(bruno, 'Rocky');
      const { levelId } = await globalLevel();

      const response = await send(ana, 'post', '/api/training-logs', body(brunoPet, levelId));
      const missing = await send(
        ana,
        'post',
        '/api/training-logs',
        body('0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10', levelId),
      );
      expect(response.status).toBe(404);
      // Mismo comportamiento externo que un recurso inexistente.
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual(response.body);
      expect(await count()).toBe(0);
    });

    it('Ana no puede usar un ejercicio personalizado de Bruno, pero sí uno predefinido', async () => {
      const ana = await createUser('ana@example.com');
      const bruno = await createUser('bruno@example.com');
      const pet = await createPet(ana);
      const privado = await createExercise(bruno);

      const denied = await send(
        ana,
        'post',
        '/api/training-logs',
        body(pet, privado.levels.facil ?? ''),
      );
      expect(denied.status).toBe(404);
      expect(await count()).toBe(0);

      const { levelId } = await globalLevel();
      expect((await send(ana, 'post', '/api/training-logs', body(pet, levelId))).status).toBe(201);
    });

    it('Bruno sí puede usar su propio ejercicio personalizado', async () => {
      const bruno = await createUser('bruno@example.com');
      const pet = await createPet(bruno);
      const propio = await createExercise(bruno);
      const response = await send(
        bruno,
        'post',
        '/api/training-logs',
        body(pet, propio.levels.intermedio ?? ''),
      );
      expect(response.status).toBe(201);
      expect(response.body.trainingLog).toMatchObject({
        exerciseId: propio.exerciseId,
        difficulty: 'intermedio',
      });
    });

    it('el ejercicio se deriva del nivel: no se puede enviar uno distinto', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { exerciseId, levelId } = await globalLevel();
      const other = await createExercise(ana);
      const response = await send(ana, 'post', '/api/training-logs', {
        ...body(pet, levelId),
        exerciseId: other.exerciseId,
      });
      expect(response.status).toBe(400);
      const ok = await send(ana, 'post', '/api/training-logs', body(pet, levelId));
      expect(ok.body.trainingLog.exerciseId).toBe(exerciseId);
    });

    it('Ana no puede consultar, editar ni borrar sesiones de Bruno (404 como si no existieran)', async () => {
      const ana = await createUser('ana@example.com');
      const bruno = await createUser('bruno@example.com');
      const anaPet = await createPet(ana);
      const brunoPet = await createPet(bruno, 'Rocky');
      const { levelId } = await globalLevel();
      const brunoLog = (await send(bruno, 'post', '/api/training-logs', body(brunoPet, levelId)))
        .body.trainingLog.id;
      const path = `/api/training-logs/${brunoLog}`;

      expect((await get(ana, path)).status).toBe(404);
      expect((await send(ana, 'put', path, body(anaPet, levelId, { score: 0 }))).status).toBe(404);
      expect((await send(ana, 'delete', path)).status).toBe(404);
      const intact = await pool.query('SELECT score, pet_id FROM training_logs WHERE id = $1', [
        brunoLog,
      ]);
      expect(intact.rows[0]).toMatchObject({ score: 3, pet_id: brunoPet });
    });

    it('Ana no puede mover una sesión suya a una mascota de Bruno ni a su ejercicio privado', async () => {
      const ana = await createUser('ana@example.com');
      const bruno = await createUser('bruno@example.com');
      const anaPet = await createPet(ana);
      const brunoPet = await createPet(bruno, 'Rocky');
      const brunoExercise = await createExercise(bruno);
      const { levelId } = await globalLevel();
      const log = (await send(ana, 'post', '/api/training-logs', body(anaPet, levelId))).body
        .trainingLog.id;

      const path = `/api/training-logs/${log}`;
      expect((await send(ana, 'put', path, body(brunoPet, levelId))).status).toBe(404);
      expect(
        (await send(ana, 'put', path, body(anaPet, brunoExercise.levels.facil ?? ''))).status,
      ).toBe(404);
      const row = await pool.query('SELECT pet_id, level_id FROM training_logs WHERE id = $1', [
        log,
      ]);
      expect(row.rows[0]).toMatchObject({ pet_id: anaPet, level_id: levelId });
    });

    it('los listados (con filtros y paginados) nunca mezclan datos de usuarios', async () => {
      const ana = await createUser('ana@example.com');
      const bruno = await createUser('bruno@example.com');
      const anaPet = await createPet(ana);
      const brunoPet = await createPet(bruno, 'Rocky');
      const { levelId, exerciseId } = await globalLevel();
      for (let i = 0; i < 3; i += 1) {
        await send(ana, 'post', '/api/training-logs', body(anaPet, levelId));
        await send(bruno, 'post', '/api/training-logs', body(brunoPet, levelId));
      }

      const all = trainingLogListResponseSchema.parse((await get(ana, '/api/training-logs')).body);
      expect(all.trainingLogs).toHaveLength(3);
      expect(all.trainingLogs.every((log) => log.petId === anaPet)).toBe(true);

      const byExercise = await get(ana, `/api/training-logs?exerciseId=${exerciseId}&limit=2`);
      expect(byExercise.body.trainingLogs).toHaveLength(2);
      const next = await get(
        ana,
        `/api/training-logs?exerciseId=${exerciseId}&limit=2&cursor=${byExercise.body.nextCursor}`,
      );
      expect(next.body.trainingLogs).toHaveLength(1);
      expect(next.body.trainingLogs[0].petId).toBe(anaPet);

      // Filtrar por la mascota de otra persona es como filtrar por una que no existe.
      expect((await get(ana, `/api/training-logs?petId=${brunoPet}`)).status).toBe(404);
      // Un cursor de otra persona no revela sus datos: solo sus propias sesiones, siempre.
      const brunoList = await get(bruno, `/api/training-logs?cursor=${byExercise.body.nextCursor}`);
      expect(brunoList.status).toBe(200);
      expect(
        brunoList.body.trainingLogs.every((log: { petId: string }) => log.petId === brunoPet),
      ).toBe(true);
    });

    it('la FK compuesta impide a nivel de base de datos asociar una mascota a otro usuario', async () => {
      const ana = await createUser('ana@example.com');
      const bruno = await createUser('bruno@example.com');
      const brunoPet = await createPet(bruno, 'Rocky');
      const { exerciseId, levelId } = await globalLevel();
      await expect(
        pool.query(
          `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, trained_on, score)
           VALUES ($1, $2, $3, $4, $5, 2)`,
          [ana.id, brunoPet, exerciseId, levelId, TODAY],
        ),
      ).rejects.toMatchObject({ code: '23503' });
    });

    it('la FK compuesta impide asociar un nivel a un ejercicio que no es el suyo', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { levelId } = await globalLevel();
      const otro = await createExercise(ana);
      await expect(
        pool.query(
          `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, trained_on, score)
           VALUES ($1, $2, $3, $4, $5, 2)`,
          [ana.id, pet, otro.exerciseId, levelId, TODAY],
        ),
      ).rejects.toMatchObject({ code: '23503' });
    });
  });

  describe('paginación', () => {
    it('es estable con muchas sesiones que comparten fecha: sin omisiones ni duplicados', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { exerciseId, levelId } = await globalLevel();
      // 7 sesiones el mismo día y 2 en otro, con la misma created_at (una sola sentencia).
      await pool.query(
        `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, trained_on, score, created_at)
         SELECT $1, $2, $3, $4, $5::date, g % 5, '2026-10-29T10:00:00Z'
         FROM generate_series(1, 7) AS g`,
        [ana.id, pet, exerciseId, levelId, TODAY],
      );
      await pool.query(
        `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, trained_on, score)
         SELECT $1, $2, $3, $4, $5::date, 1 FROM generate_series(1, 2)`,
        [ana.id, pet, exerciseId, levelId, MIN_DATE],
      );

      const seen: string[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 10; page += 1) {
        const response = await get(
          ana,
          `/api/training-logs?limit=4${cursor ? `&cursor=${cursor}` : ''}`,
        );
        expect(response.status).toBe(200);
        seen.push(...response.body.trainingLogs.map((log: { id: string }) => log.id));
        cursor = response.body.nextCursor;
        if (cursor === null) break;
      }
      expect(seen).toHaveLength(9);
      expect(new Set(seen).size).toBe(9);

      const dates = (await get(ana, '/api/training-logs?limit=50')).body.trainingLogs.map(
        (log: { trainedOn: string }) => log.trainedOn,
      );
      expect(dates).toEqual([...dates].sort().reverse());
    });

    it('filtra por rango de fechas inclusivo', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { levelId } = await globalLevel();
      await send(ana, 'post', '/api/training-logs', body(pet, levelId, { trainedOn: MIN_DATE }));
      await send(ana, 'post', '/api/training-logs', body(pet, levelId, { trainedOn: TODAY }));
      const onlyToday = await get(ana, `/api/training-logs?from=${TODAY}&to=${TODAY}`);
      expect(onlyToday.body.trainingLogs).toHaveLength(1);
      const both = await get(ana, `/api/training-logs?from=${MIN_DATE}&to=${TODAY}`);
      expect(both.body.trainingLogs).toHaveLength(2);
    });
  });

  describe('integridad del catálogo y de las mascotas', () => {
    it('no se puede eliminar un ejercicio personalizado con sesiones (409) y no se pierde nada', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const propio = await createExercise(ana);
      await send(ana, 'post', '/api/training-logs', body(pet, propio.levels.facil ?? ''));

      const response = await send(ana, 'delete', `/api/exercises/${propio.exerciseId}`);
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('EXERCISE_IN_USE');
      expect(JSON.stringify(response.body)).not.toMatch(/constraint|training_logs_/);
      expect(await count()).toBe(1);
      expect(
        (
          await pool.query('SELECT 1 FROM exercise_levels WHERE exercise_id = $1', [
            propio.exerciseId,
          ])
        ).rowCount,
      ).toBe(2);
    });

    it('un ejercicio sin sesiones sí se puede eliminar', async () => {
      const ana = await createUser('ana@example.com');
      const propio = await createExercise(ana);
      expect((await send(ana, 'delete', `/api/exercises/${propio.exerciseId}`)).status).toBe(204);
    });

    it('al editar, quitar un nivel con sesiones se rechaza entero (409) y se conservan los ids', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const propio = await createExercise(ana, ['facil', 'intermedio']);
      await send(ana, 'post', '/api/training-logs', body(pet, propio.levels.intermedio ?? ''));

      const level = (difficulty: string) => ({
        difficulty,
        instructions: 'Nuevas instrucciones',
        successCriteria: 'Nuevo criterio',
      });
      // Omite el nivel intermedio, que tiene una sesión.
      const rejected = await send(ana, 'put', `/api/exercises/${propio.exerciseId}`, {
        name: 'Renombrado',
        category: 'obediencia',
        levels: [level('facil')],
      });
      expect(rejected.status).toBe(409);
      expect(rejected.body.error.code).toBe('EXERCISE_IN_USE');
      const unchanged = await pool.query<{ name: string }>(
        'SELECT name FROM exercises WHERE id = $1',
        [propio.exerciseId],
      );
      expect(unchanged.rows[0]?.name).toBe('Propio');
      expect(
        (
          await pool.query('SELECT 1 FROM exercise_levels WHERE exercise_id = $1', [
            propio.exerciseId,
          ])
        ).rowCount,
      ).toBe(2);

      // Mantener los dos niveles sí se permite y no cambia sus identificadores.
      const accepted = await send(ana, 'put', `/api/exercises/${propio.exerciseId}`, {
        name: 'Renombrado',
        category: 'obediencia',
        levels: [level('facil'), level('intermedio')],
      });
      expect(accepted.status).toBe(200);
      const ids = (accepted.body.exercise.levels as { id: string }[]).map((l) => l.id).sort();
      expect(ids).toEqual([propio.levels.facil, propio.levels.intermedio].sort());
      expect(await count()).toBe(1);
    });

    it('al editar, quitar un nivel sin sesiones sigue permitido', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const propio = await createExercise(ana, ['facil', 'intermedio']);
      await send(ana, 'post', '/api/training-logs', body(pet, propio.levels.facil ?? ''));
      const response = await send(ana, 'put', `/api/exercises/${propio.exerciseId}`, {
        name: 'Propio',
        category: 'obediencia',
        levels: [{ difficulty: 'facil', instructions: 'Otra', successCriteria: 'Otro' }],
      });
      expect(response.status).toBe(200);
      expect(response.body.exercise.levels).toHaveLength(1);
    });

    it('al eliminar una mascota se elimina su historial, y solo el suyo', async () => {
      const ana = await createUser('ana@example.com');
      const luna = await createPet(ana, 'Luna');
      const kira = await createPet(ana, 'Kira');
      const { levelId } = await globalLevel();
      await send(ana, 'post', '/api/training-logs', body(luna, levelId));
      await send(ana, 'post', '/api/training-logs', body(luna, levelId));
      await send(ana, 'post', '/api/training-logs', body(kira, levelId));

      expect((await send(ana, 'delete', `/api/pets/${luna}`)).status).toBe(204);
      expect(await count('pet_id = $1', [luna])).toBe(0);
      expect(await count('pet_id = $1', [kira])).toBe(1);
    });

    it('al eliminar una cuenta se eliminan sus sesiones, mascotas y ejercicios aunque haya referencias', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const propio = await createExercise(ana);
      await send(ana, 'post', '/api/training-logs', body(pet, propio.levels.facil ?? ''));
      await pool.query('DELETE FROM users WHERE id = $1', [ana.id]);
      expect(await count()).toBe(0);
      expect(
        (await pool.query('SELECT 1 FROM exercises WHERE user_id = $1', [ana.id])).rowCount,
      ).toBe(0);
    });

    it('la base de datos impide borrar directamente un nivel con sesiones', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const propio = await createExercise(ana);
      await send(ana, 'post', '/api/training-logs', body(pet, propio.levels.facil ?? ''));
      await expect(
        pool.query('DELETE FROM exercise_levels WHERE id = $1', [propio.levels.facil]),
      ).rejects.toMatchObject({ code: '23503' });
    });
  });

  describe('turnos: registros con y sin turno', () => {
    // Registro CON turno, insertado directamente (la API de puntuación diaria llega en una fase posterior).
    const insertShifted = async (
      user: TestUser,
      pet: string,
      ids: { exerciseId: string; levelId: string },
      shift: string,
      trainedOn = TODAY,
      score = 3,
    ): Promise<string> =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, trained_on, score, shift)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [user.id, pet, ids.exerciseId, ids.levelId, trainedOn, score, shift],
        )
      ).rows[0]?.id ?? '';
    const stored = async (id: string) =>
      (
        await pool.query<{
          shift: string | null;
          exercise_id: string;
          level_id: string;
          pet_id: string;
          trained_on: string;
          score: number;
          notes: string | null;
        }>(
          `SELECT shift, exercise_id, level_id, pet_id, to_char(trained_on, 'YYYY-MM-DD') AS trained_on,
                  score, notes FROM training_logs WHERE id = $1`,
          [id],
        )
      ).rows[0];
    // Segundo nivel del ejercicio predefinido, para cambiar de nivel sin cambiar de ejercicio.
    const extraLevel = async (exerciseId: string): Promise<string> =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
           VALUES ($1, 'intermedio', 'Instrucciones', 'Criterio') RETURNING id`,
          [exerciseId],
        )
      ).rows[0]?.id ?? '';

    it('«Registrar sesión» crea el registro sin turno y con el exercise_id derivado del nivel', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const global = await globalLevel();
      const propio = await createExercise(ana);

      const created = await send(ana, 'post', '/api/training-logs', body(pet, global.levelId));
      expect(created.status).toBe(201);
      expect(created.body.trainingLog).toMatchObject({
        shift: null,
        exerciseId: global.exerciseId,
      });
      expect(await stored(created.body.trainingLog.id)).toMatchObject({
        shift: null,
        exercise_id: global.exerciseId,
      });

      const custom = await send(
        ana,
        'post',
        '/api/training-logs',
        body(pet, propio.levels.facil ?? ''),
      );
      expect(await stored(custom.body.trainingLog.id)).toMatchObject({
        shift: null,
        exercise_id: propio.exerciseId,
      });
    });

    it('el cliente no puede aportar el turno ni el ejercicio al crear', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { exerciseId, levelId } = await globalLevel();
      const otro = await createExercise(ana);
      for (const extra of [{ shift: 'tarde' }, { exerciseId: otro.exerciseId }, { exerciseId }]) {
        expect(
          (await send(ana, 'post', '/api/training-logs', { ...body(pet, levelId), ...extra }))
            .status,
        ).toBe(400);
      }
      expect(await count()).toBe(0);
    });

    it('el listado devuelve el turno de cada registro y filtra por turno sin perder los sin turno', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const global = await globalLevel();
      await insertShifted(ana, pet, global, 'casa');
      await insertShifted(ana, pet, global, 'tarde');
      await insertShifted(ana, pet, global, 'noche');
      await send(ana, 'post', '/api/training-logs', body(pet, global.levelId)); // sin turno

      const all = trainingLogListResponseSchema.parse((await get(ana, '/api/training-logs')).body);
      expect(all.trainingLogs.map((log) => log.shift).sort()).toEqual(
        [null, 'casa', 'noche', 'tarde'].sort(),
      );

      for (const shift of ['casa', 'tarde', 'noche']) {
        const filtered = await get(ana, `/api/training-logs?shift=${shift}`);
        expect(filtered.status).toBe(200);
        expect(filtered.body.trainingLogs.map((log: { shift: string }) => log.shift)).toEqual([
          shift,
        ]);
      }
      expect((await get(ana, '/api/training-logs?shift=manana')).body.trainingLogs).toEqual([]);
      expect((await get(ana, '/api/training-logs?shift=madrugada')).status).toBe(400);

      // El filtro de turno se combina con el de mascota y con la paginación.
      const paged = await get(ana, `/api/training-logs?petId=${pet}&limit=2`);
      expect(paged.body.trainingLogs).toHaveLength(2);
      expect(paged.body.nextCursor).not.toBeNull();
    });

    it('el filtro por turno no mezcla datos de otros usuarios', async () => {
      const ana = await createUser('ana@example.com');
      const bruno = await createUser('bruno@example.com');
      const anaPet = await createPet(ana);
      const brunoPet = await createPet(bruno, 'Rocky');
      const global = await globalLevel();
      await insertShifted(ana, anaPet, global, 'tarde');
      await insertShifted(bruno, brunoPet, global, 'tarde');
      const list = await get(ana, '/api/training-logs?shift=tarde');
      expect(list.body.trainingLogs).toHaveLength(1);
      expect(list.body.trainingLogs[0].petId).toBe(anaPet);
    });

    it('en un registro con turno se pueden cambiar nivel (del mismo ejercicio), puntuación y observaciones', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const global = await globalLevel();
      const second = await extraLevel(global.exerciseId);
      const id = await insertShifted(ana, pet, global, 'tarde');

      const response = await send(
        ana,
        'put',
        `/api/training-logs/${id}`,
        body(pet, second, { score: 1, notes: 'Corregido' }),
      );
      expect(response.status).toBe(200);
      expect(response.body.trainingLog).toMatchObject({
        shift: 'tarde',
        levelId: second,
        exerciseId: global.exerciseId,
        score: 1,
        notes: 'Corregido',
      });
      expect(await stored(id)).toMatchObject({ shift: 'tarde', level_id: second, score: 1 });
    });

    it('en un registro con turno NO se pueden cambiar mascota, fecha, ejercicio ni turno', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const otherPet = await createPet(ana, 'Kira');
      const global = await globalLevel();
      const propio = await createExercise(ana);
      const id = await insertShifted(ana, pet, global, 'tarde');
      const path = `/api/training-logs/${id}`;
      const before = await stored(id);

      const attempts: Array<[string, Record<string, unknown>, string]> = [
        ['mascota', { petId: otherPet }, 'petId'],
        ['fecha', { trainedOn: MIN_DATE }, 'trainedOn'],
        ['ejercicio (nivel de otro ejercicio)', { levelId: propio.levels.facil }, 'levelId'],
      ];
      for (const [, override, field] of attempts) {
        const response = await send(ana, 'put', path, body(pet, global.levelId, override));
        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe('VALIDATION_ERROR');
        expect(response.body.error.details.map((d: { path: string }) => d.path)).toContain(field);
      }
      // El turno y el ejercicio ni siquiera se aceptan en el cuerpo.
      for (const extra of [{ shift: 'noche' }, { exerciseId: propio.exerciseId }]) {
        expect(
          (await send(ana, 'put', path, { ...body(pet, global.levelId), ...extra })).status,
        ).toBe(400);
      }
      expect(await stored(id)).toEqual(before);
    });

    it('un nivel privado ajeno o inexistente al editar un registro con turno responde 404', async () => {
      const ana = await createUser('ana@example.com');
      const bruno = await createUser('bruno@example.com');
      const pet = await createPet(ana);
      const global = await globalLevel();
      const privado = await createExercise(bruno);
      const id = await insertShifted(ana, pet, global, 'noche');
      const response = await send(
        ana,
        'put',
        `/api/training-logs/${id}`,
        body(pet, privado.levels.facil ?? '', {}),
      );
      expect(response.status).toBe(404);
      expect((await stored(id))?.level_id).toBe(global.levelId);
    });

    it('un registro con turno de más de 30 días se corrige sin cambiar la fecha', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const global = await globalLevel();
      const id = await insertShifted(ana, pet, global, 'casa', '2020-05-01', 2);
      const response = await send(
        ana,
        'put',
        `/api/training-logs/${id}`,
        body(pet, global.levelId, { trainedOn: '2020-05-01', score: 4 }),
      );
      expect(response.status).toBe(200);
      expect(await stored(id)).toMatchObject({ trained_on: '2020-05-01', score: 4, shift: 'casa' });
    });

    it('Bruno no puede consultar, editar ni borrar un registro con turno de Ana', async () => {
      const ana = await createUser('ana@example.com');
      const bruno = await createUser('bruno@example.com');
      const pet = await createPet(ana);
      const brunoPet = await createPet(bruno, 'Rocky');
      const global = await globalLevel();
      const id = await insertShifted(ana, pet, global, 'tarde');
      const path = `/api/training-logs/${id}`;
      expect((await get(bruno, path)).status).toBe(404);
      expect((await send(bruno, 'put', path, body(brunoPet, global.levelId))).status).toBe(404);
      expect((await send(bruno, 'delete', path)).status).toBe(404);
      expect(await stored(id)).toMatchObject({ score: 3, shift: 'tarde' });
    });

    it('un registro heredado (sin turno) mantiene sus reglas: puede cambiar mascota, fecha y ejercicio', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const otherPet = await createPet(ana, 'Kira');
      const global = await globalLevel();
      const propio = await createExercise(ana);
      const created = await send(ana, 'post', '/api/training-logs', body(pet, global.levelId));
      const id = created.body.trainingLog.id;

      const moved = await send(
        ana,
        'put',
        `/api/training-logs/${id}`,
        body(otherPet, propio.levels.facil ?? '', { trainedOn: MIN_DATE, score: 1 }),
      );
      expect(moved.status).toBe(200);
      expect(moved.body.trainingLog).toMatchObject({
        shift: null,
        petId: otherPet,
        exerciseId: propio.exerciseId,
        trainedOn: MIN_DATE,
      });
      // exercise_id sigue al nivel nuevo y el registro sigue sin turno.
      expect(await stored(id)).toMatchObject({
        shift: null,
        pet_id: otherPet,
        exercise_id: propio.exerciseId,
        level_id: propio.levels.facil,
      });
    });

    it('borrar un registro con turno elimina solo ese registro', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const global = await globalLevel();
      const a = await insertShifted(ana, pet, global, 'casa');
      const b = await insertShifted(ana, pet, global, 'tarde');
      expect((await send(ana, 'delete', `/api/training-logs/${a}`)).status).toBe(204);
      expect(await stored(a)).toBeUndefined();
      expect(await stored(b)).toBeDefined();
    });

    it('la base de datos impide dos puntuaciones del mismo ejercicio, día y turno, pero no en otro turno ni sin turno', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const global = await globalLevel();
      await insertShifted(ana, pet, global, 'tarde');
      await expect(insertShifted(ana, pet, global, 'tarde')).rejects.toMatchObject({
        code: '23505',
      });
      await expect(insertShifted(ana, pet, global, 'noche')).resolves.toBeTruthy();
      // Sin turno siguen siendo posibles las repeticiones (flujo «Registrar sesión»).
      expect(
        (await send(ana, 'post', '/api/training-logs', body(pet, global.levelId))).status,
      ).toBe(201);
      expect(
        (await send(ana, 'post', '/api/training-logs', body(pet, global.levelId))).status,
      ).toBe(201);
    });
  });
});
