import { trainingStatsResponseSchema, type TrainingShift } from '@dog-training/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createPostgresAuthService } from '../auth/postgresAuthService.js';
import { generateCsrfToken, generateSessionId, hashSessionId } from '../auth/sessionTokens.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { testAppDeps } from '../testing/testApp.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { createTrainingLogRepository } from './trainingLogRepository.js';

// Agregación REAL de getStats contra PostgreSQL de pruebas (openTestPool exige una base *_test marcada
// como desechable). Los registros se insertan directamente, con fechas fijas: el intervalo de 30 días solo
// limita la escritura por la API, no la lectura.

interface Fixture {
  userId: string;
  cookie: string;
  petId: string;
  e1: { exerciseId: string; levelId: string };
  e2: { exerciseId: string; levelId: string };
}

describe('getStats con PostgreSQL de pruebas', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;
  let repo: ReturnType<typeof createTrainingLogRepository>;

  const createUser = async (email: string) => {
    const created = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, email_verified_at)
       VALUES ($1, 'hash-de-prueba', now()) RETURNING id`,
      [email],
    );
    const id = created.rows[0]?.id ?? '';
    const sessionId = generateSessionId();
    await pool.query(
      `INSERT INTO sessions (id_hash, user_id, csrf_token, expires_at)
       VALUES ($1, $2, $3, now() + interval '30 days')`,
      [hashSessionId(sessionId), id, generateCsrfToken()],
    );
    return { id, cookie: `dogapp_sid=${sessionId}` };
  };

  const createPet = async (userId: string, name: string): Promise<string> =>
    (
      await pool.query<{ id: string }>(
        'INSERT INTO pets (user_id, name) VALUES ($1, $2) RETURNING id',
        [userId, name],
      )
    ).rows[0]?.id ?? '';

  const createExercise = async (userId: string, name: string) => {
    const exercise = await pool.query<{ id: string }>(
      `INSERT INTO exercises (user_id, category, name) VALUES ($1, 'obediencia', $2) RETURNING id`,
      [userId, name],
    );
    const exerciseId = exercise.rows[0]?.id ?? '';
    const level = await pool.query<{ id: string }>(
      `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
       VALUES ($1, 'facil', 'Instrucciones', 'Criterio') RETURNING id`,
      [exerciseId],
    );
    return { exerciseId, levelId: level.rows[0]?.id ?? '' };
  };

  const insertLog = async (
    f: Fixture,
    ex: { exerciseId: string; levelId: string },
    date: string,
    score: number,
    shift: TrainingShift | null,
    petId = f.petId,
  ) => {
    await pool.query(
      `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, shift, trained_on, score)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7)`,
      [f.userId, petId, ex.exerciseId, ex.levelId, shift, date, score],
    );
  };

  // Usuario A con la mascota Luna y dos ejercicios. Semana de lunes 2026-10-19: domingo 25. Semana del
  // 26: lunes 26, miércoles 28 y domingo 1 de noviembre. Semana del 2 de noviembre: lunes 2.
  //   25/10 E1 sin turno 1
  //   26/10 E1 casa 0, E1 mañana 4, E2 casa 3
  //   28/10 E1 casa 3
  //   01/11 E2 noche 2
  //   02/11 E1 casa 4
  const seedMain = async (): Promise<Fixture> => {
    const user = await createUser('ana@example.com');
    const f: Fixture = {
      userId: user.id,
      cookie: user.cookie,
      petId: await createPet(user.id, 'Luna'),
      e1: await createExercise(user.id, 'Sentado propio'),
      e2: await createExercise(user.id, 'Quieto propio'),
    };
    await insertLog(f, f.e1, '2026-10-25', 1, null);
    await insertLog(f, f.e1, '2026-10-26', 0, 'casa');
    await insertLog(f, f.e1, '2026-10-26', 4, 'manana');
    await insertLog(f, f.e2, '2026-10-26', 3, 'casa');
    await insertLog(f, f.e1, '2026-10-28', 3, 'casa');
    await insertLog(f, f.e2, '2026-11-01', 2, 'noche');
    await insertLog(f, f.e1, '2026-11-02', 4, 'casa');
    return f;
  };

  const RANGE = { from: '2026-10-01', to: '2026-11-30' };

  beforeAll(async () => {
    pool = await openTestPool();
    repo = createTrainingLogRepository(pool);
    app = createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService: await createPostgresAuthService(pool),
        trainingLogRepository: repo,
      }),
    );
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  it('media diaria de toda la mascota: solo los días con registros, el 0 cuenta y no hay huecos rellenos', async () => {
    const f = await seedMain();
    const stats = await repo.getStats(f.userId, { petId: f.petId, ...RANGE });
    expect(stats?.series).toEqual([
      { date: '2026-10-25', averageScore: 1, scoreCount: 1 },
      { date: '2026-10-26', averageScore: 2.33, scoreCount: 3 }, // (0 + 4 + 3) / 3, redondeado
      { date: '2026-10-28', averageScore: 3, scoreCount: 1 },
      { date: '2026-11-01', averageScore: 2, scoreCount: 1 },
      { date: '2026-11-02', averageScore: 4, scoreCount: 1 },
    ]);
  });

  it('resumen semanal de lunes a domingo (el domingo 25 cae en la semana anterior)', async () => {
    const f = await seedMain();
    const stats = await repo.getStats(f.userId, { petId: f.petId, ...RANGE });
    expect(stats?.weeks).toEqual([
      { weekStart: '2026-10-19', activeDays: 1, scoreCount: 1, averageScore: 1 },
      // 26, 28 y 1/11: 3 días, 5 puntuaciones (0, 4, 3, 3, 2) → 12 / 5
      { weekStart: '2026-10-26', activeDays: 3, scoreCount: 5, averageScore: 2.4 },
      { weekStart: '2026-11-02', activeDays: 1, scoreCount: 1, averageScore: 4 },
    ]);
  });

  it('con un ejercicio seleccionado solo cuentan sus puntuaciones', async () => {
    const f = await seedMain();
    const stats = await repo.getStats(f.userId, {
      petId: f.petId,
      ...RANGE,
      exerciseId: f.e1.exerciseId,
    });
    expect(stats?.series).toEqual([
      { date: '2026-10-25', averageScore: 1, scoreCount: 1 },
      { date: '2026-10-26', averageScore: 2, scoreCount: 2 }, // E2 (3) no entra
      { date: '2026-10-28', averageScore: 3, scoreCount: 1 },
      { date: '2026-11-02', averageScore: 4, scoreCount: 1 },
    ]);
    expect(stats?.weeks).toEqual([
      { weekStart: '2026-10-19', activeDays: 1, scoreCount: 1, averageScore: 1 },
      { weekStart: '2026-10-26', activeDays: 2, scoreCount: 3, averageScore: 2.33 },
      { weekStart: '2026-11-02', activeDays: 1, scoreCount: 1, averageScore: 4 },
    ]);
  });

  it('el filtro por turno excluye los demás turnos y los registros sin turno', async () => {
    const f = await seedMain();
    const stats = await repo.getStats(f.userId, { petId: f.petId, ...RANGE, shift: 'casa' });
    expect(stats?.series).toEqual([
      { date: '2026-10-26', averageScore: 1.5, scoreCount: 2 }, // casa: 0 y 3
      { date: '2026-10-28', averageScore: 3, scoreCount: 1 },
      { date: '2026-11-02', averageScore: 4, scoreCount: 1 },
    ]);
    const combined = await repo.getStats(f.userId, {
      petId: f.petId,
      ...RANGE,
      shift: 'casa',
      exerciseId: f.e2.exerciseId,
    });
    expect(combined?.series).toEqual([{ date: '2026-10-26', averageScore: 3, scoreCount: 1 }]);
  });

  it('el intervalo es inclusivo en ambos extremos y no cuenta lo de fuera', async () => {
    const f = await seedMain();
    const stats = await repo.getStats(f.userId, {
      petId: f.petId,
      from: '2026-10-26',
      to: '2026-11-01',
    });
    expect(stats?.series.map((p) => p.date)).toEqual(['2026-10-26', '2026-10-28', '2026-11-01']);
    // La semana parcial solo suma lo que cae dentro del intervalo.
    expect(stats?.weeks).toEqual([
      { weekStart: '2026-10-26', activeDays: 3, scoreCount: 5, averageScore: 2.4 },
    ]);
  });

  it('sin registros en el intervalo devuelve listas vacías, no ceros', async () => {
    const f = await seedMain();
    const stats = await repo.getStats(f.userId, {
      petId: f.petId,
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(stats).toEqual({ series: [], weeks: [] });
  });

  it('una mascota del usuario sin registros devuelve listas vacías (no null)', async () => {
    const f = await seedMain();
    const other = await createPet(f.userId, 'Rex');
    expect(await repo.getStats(f.userId, { petId: other, ...RANGE })).toEqual({
      series: [],
      weeks: [],
    });
  });

  it('no mezcla las mascotas del mismo usuario', async () => {
    const f = await seedMain();
    const rex = await createPet(f.userId, 'Rex');
    await insertLog(f, f.e1, '2026-10-26', 1, 'casa', rex);
    const luna = await repo.getStats(f.userId, { petId: f.petId, ...RANGE });
    const rexStats = await repo.getStats(f.userId, { petId: rex, ...RANGE });
    expect(rexStats?.series).toEqual([{ date: '2026-10-26', averageScore: 1, scoreCount: 1 }]);
    expect(luna?.series.find((p) => p.date === '2026-10-26')?.scoreCount).toBe(3);
  });

  it('aislamiento: la mascota de otra persona da null y sus datos no se filtran a la propia', async () => {
    const f = await seedMain();
    const other = await createUser('luis@example.com');
    const otherPet = await createPet(other.id, 'Toby');
    const otherEx = await createExercise(other.id, 'Privado ajeno');
    await insertLog({ ...f, userId: other.id }, otherEx, '2026-10-26', 4, 'casa', otherPet);

    // Consultar la mascota ajena con el usuario A.
    expect(await repo.getStats(f.userId, { petId: otherPet, ...RANGE })).toBeNull();
    // Un ejercicio privado ajeno tampoco es accesible.
    expect(
      await repo.getStats(f.userId, { petId: f.petId, ...RANGE, exerciseId: otherEx.exerciseId }),
    ).toBeNull();
    // Las estadísticas de A no cambian por los registros de B.
    const stats = await repo.getStats(f.userId, { petId: f.petId, ...RANGE });
    expect(stats?.series.find((p) => p.date === '2026-10-26')?.scoreCount).toBe(3);
    // Mascota inexistente.
    expect(
      await repo.getStats(f.userId, { petId: '00000000-0000-4000-8000-000000000000', ...RANGE }),
    ).toBeNull();
  });

  it('un ejercicio predefinido (global) es accesible para el filtro', async () => {
    const f = await seedMain();
    const global = await pool.query<{ id: string }>(
      `INSERT INTO exercises (slug, category, name, position)
       VALUES ('sentado-stats', 'obediencia', 'Sentado', 99) RETURNING id`,
    );
    const stats = await repo.getStats(f.userId, {
      petId: f.petId,
      ...RANGE,
      exerciseId: global.rows[0]?.id ?? '',
    });
    expect(stats).toEqual({ series: [], weeks: [] });
  });

  it('el endpoint HTTP devuelve el contrato con datos reales de la sesión', async () => {
    const f = await seedMain();
    const response = await request(app)
      .get(`/api/pets/${f.petId}/stats?from=2026-10-26&to=2026-11-01&exerciseId=${f.e1.exerciseId}`)
      .set('Cookie', f.cookie);
    expect(response.status).toBe(200);
    const { stats } = trainingStatsResponseSchema.parse(response.body);
    expect(stats.series).toEqual([
      { date: '2026-10-26', averageScore: 2, scoreCount: 2 },
      { date: '2026-10-28', averageScore: 3, scoreCount: 1 },
    ]);

    const other = await createUser('luis@example.com');
    const foreign = await request(app)
      .get(`/api/pets/${f.petId}/stats`)
      .set('Cookie', other.cookie);
    expect(foreign.status).toBe(404);
  });
});
