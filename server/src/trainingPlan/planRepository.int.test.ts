import {
  trainingDaySchema,
  trainingPlanSchema,
  type TrainingPlanData,
  type TrainingShift,
} from '@dog-training/shared';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { createPlanRepository, type PlanRepository } from './planRepository.js';

// Pruebas contra PostgreSQL de pruebas (openTestPool exige una base *_test y comprueba
// current_database() antes de escribir). Requiere la migración add-training-shifts aplicada en esa
// base. Los usuarios, mascotas y ejercicios se insertan directamente: resetTestDatabase vacía todas las
// tablas entre pruebas, incluido el catálogo que carga la migración de ejercicios.
describe('planRepository con PostgreSQL de pruebas', () => {
  let pool: pg.Pool;
  let repository: PlanRepository;

  const createUser = async (email: string): Promise<string> =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, email_verified_at)
         VALUES ($1, 'hash-de-prueba', now()) RETURNING id`,
        [email],
      )
    ).rows[0]?.id ?? '';

  // Directa: no pasa por el repositorio de mascotas, así que NO tiene filas de turnos.
  const createPet = async (userId: string, name = 'Luna'): Promise<string> =>
    (
      await pool.query<{ id: string }>(
        'INSERT INTO pets (user_id, name) VALUES ($1, $2) RETURNING id',
        [userId, name],
      )
    ).rows[0]?.id ?? '';

  // Ejercicio personalizado con un nivel; devuelve su id y el del nivel.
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

  const createGlobalExercise = async (name: string): Promise<string> => {
    const exercise = await pool.query<{ id: string }>(
      `INSERT INTO exercises (slug, category, name, position)
       VALUES ($1, 'obediencia', $2, 1) RETURNING id`,
      [name.toLowerCase(), name],
    );
    const exerciseId = exercise.rows[0]?.id ?? '';
    await pool.query(
      `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
       VALUES ($1, 'facil', 'Instrucciones', 'Criterio')`,
      [exerciseId],
    );
    return exerciseId;
  };

  const plan = (
    lists: Partial<Record<TrainingShift, string[]>> = {},
    disabled: TrainingShift[] = [],
  ): TrainingPlanData => ({
    shifts: (['casa', 'manana', 'tarde', 'noche'] as const).map((shift) => ({
      shift,
      enabled: !disabled.includes(shift),
      exerciseIds: lists[shift] ?? [],
    })),
  });

  const idsOf = async (userId: string, petId: string, shift: TrainingShift) => {
    const current = await repository.getPlan(userId, petId);
    return current?.shifts.find((s) => s.shift === shift)?.items.map((i) => i.exercise.id);
  };

  const countRows = async (table: string, petId: string): Promise<number> =>
    (
      await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE pet_id = $1`, [
        petId,
      ])
    ).rows[0]?.n ?? 0;

  beforeAll(async () => {
    pool = await openTestPool();
    repository = createPlanRepository(pool);
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  describe('getPlan', () => {
    it('devuelve los cuatro turnos activos y vacíos aunque no existan sus filas', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);

      const current = await repository.getPlan(ana, pet);
      expect(trainingPlanSchema.safeParse(current).success).toBe(true);
      expect(current?.shifts.map((s) => [s.shift, s.enabled, s.items.length])).toEqual([
        ['casa', true, 0],
        ['manana', true, 0],
        ['tarde', true, 0],
        ['noche', true, 0],
      ]);
    });

    it('una mascota ajena o inexistente da null', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const pet = await createPet(ana);

      expect(await repository.getPlan(bea, pet)).toBeNull();
      expect(await repository.getPlan(ana, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10')).toBeNull();
    });
  });

  describe('replacePlan', () => {
    it('guarda estado, ejercicios y orden, y devuelve el plan con los ejercicios y sus niveles', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'Propio A');
      const b = await createGlobalExercise('Sentado');

      const result = await repository.replacePlan(
        ana,
        pet,
        plan({ casa: [b, a.exerciseId], noche: [a.exerciseId] }, ['tarde']),
      );

      expect(result.replaced).toBe(true);
      if (!result.replaced) return;
      expect(trainingPlanSchema.safeParse(result.plan).success).toBe(true);
      expect(result.plan.shifts.map((s) => s.enabled)).toEqual([true, true, false, true]);
      expect(result.plan.shifts[0]?.items.map((i) => [i.position, i.exercise.id])).toEqual([
        [0, b],
        [1, a.exerciseId],
      ]);
      expect(result.plan.shifts[0]?.items[0]?.exercise).toMatchObject({
        scope: 'global',
        levels: [{ difficulty: 'facil' }],
      });
      expect(result.plan.shifts[3]?.items.map((i) => i.exercise.id)).toEqual([a.exerciseId]);
      expect(await countRows('pet_training_shifts', pet)).toBe(4);
      // Lo mismo que devuelve getPlan.
      expect(await repository.getPlan(ana, pet)).toEqual(result.plan);
    });

    it('reemplaza, no añade: lo que no figura se quita y los que se conservan mantienen su id', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = (await createExercise(ana, 'A')).exerciseId;
      const b = (await createExercise(ana, 'B')).exerciseId;
      const c = (await createExercise(ana, 'C')).exerciseId;

      const first = await repository.replacePlan(ana, pet, plan({ casa: [a, b] }));
      const idOfA = first.replaced
        ? first.plan.shifts[0]?.items.find((i) => i.exercise.id === a)?.id
        : undefined;

      await repository.replacePlan(ana, pet, plan({ casa: [c, a] }));
      expect(idOfA).toBeDefined();
      expect(await idsOf(ana, pet, 'casa')).toEqual([c, a]);
      const again = await repository.getPlan(ana, pet);
      expect(again?.shifts[0]?.items.find((i) => i.exercise.id === a)?.id).toBe(idOfA);
      expect(await countRows('pet_plan_items', pet)).toBe(2);

      await repository.replacePlan(ana, pet, plan());
      expect(await countRows('pet_plan_items', pet)).toBe(0);
    });

    it('permite permutar posiciones y reordenar (la unicidad diferible se comprueba al confirmar)', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const ids = await Promise.all(
        ['A', 'B', 'C', 'D'].map(async (name) => (await createExercise(ana, name)).exerciseId),
      );
      const [a, b, c, d] = ids as [string, string, string, string];

      await repository.replacePlan(ana, pet, plan({ casa: [a, b, c, d] }));
      await repository.replacePlan(ana, pet, plan({ casa: [d, c, b, a] }));
      expect(await idsOf(ana, pet, 'casa')).toEqual([d, c, b, a]);
      await repository.replacePlan(ana, pet, plan({ casa: [b, a, d, c] }));
      expect(await idsOf(ana, pet, 'casa')).toEqual([b, a, d, c]);
    });

    it('un ejercicio puede estar en varios turnos, cada uno con su propia posición', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = (await createExercise(ana, 'A')).exerciseId;
      const b = (await createExercise(ana, 'B')).exerciseId;

      await repository.replacePlan(
        ana,
        pet,
        plan({ casa: [a], manana: [b, a], tarde: [a], noche: [a, b] }),
      );
      expect(await idsOf(ana, pet, 'casa')).toEqual([a]);
      expect(await idsOf(ana, pet, 'manana')).toEqual([b, a]);
      expect(await idsOf(ana, pet, 'noche')).toEqual([a, b]);
    });

    it('desactivar un turno conserva su lista, y reactivarlo la recupera', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = (await createExercise(ana, 'A')).exerciseId;

      await repository.replacePlan(ana, pet, plan({ tarde: [a] }));
      await repository.replacePlan(ana, pet, plan({ tarde: [a] }, ['tarde']));
      const disabled = await repository.getPlan(ana, pet);
      expect(disabled?.shifts[2]).toMatchObject({ shift: 'tarde', enabled: false });
      expect(disabled?.shifts[2]?.items).toHaveLength(1);

      await repository.replacePlan(ana, pet, plan({ tarde: [a] }));
      expect((await repository.getPlan(ana, pet))?.shifts[2]?.enabled).toBe(true);
    });

    it('admite 30 ejercicios en un turno y la base de datos rechaza el 31 sin cambiar el plan', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const created = await pool.query<{ id: string }>(
        `INSERT INTO exercises (user_id, category, name)
         SELECT $1, 'obediencia', 'Ejercicio ' || g FROM generate_series(1, 31) g RETURNING id`,
        [ana],
      );
      const ids = created.rows.map((row) => row.id);

      const full = await repository.replacePlan(ana, pet, plan({ casa: ids.slice(0, 30) }));
      expect(full.replaced).toBe(true);
      expect(await idsOf(ana, pet, 'casa')).toHaveLength(30);

      // El repositorio no valida el máximo (lo hace el esquema compartido): aquí actúa la restricción
      // de la base de datos y la transacción se deshace entera.
      await expect(repository.replacePlan(ana, pet, plan({ casa: ids }))).rejects.toThrow();
      expect(await idsOf(ana, pet, 'casa')).toEqual(ids.slice(0, 30));
    });

    it('una mascota ajena o inexistente no se modifica', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const pet = await createPet(ana);
      const a = (await createExercise(ana, 'A')).exerciseId;
      const beas = (await createExercise(bea, 'B')).exerciseId;
      await repository.replacePlan(ana, pet, plan({ casa: [a] }));

      expect(await repository.replacePlan(bea, pet, plan({ casa: [beas] }))).toEqual({
        replaced: false,
        reason: 'pet_not_found',
      });
      expect(
        await repository.replacePlan(ana, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10', plan()),
      ).toEqual({ replaced: false, reason: 'pet_not_found' });
      expect(await idsOf(ana, pet, 'casa')).toEqual([a]);
    });

    it('un ejercicio de otra persona o inexistente se rechaza sin cambiar nada', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const pet = await createPet(ana);
      const own = (await createExercise(ana, 'Propio')).exerciseId;
      const foreign = (await createExercise(bea, 'Ajeno')).exerciseId;
      await repository.replacePlan(ana, pet, plan({ casa: [own] }, ['noche']));

      for (const bad of [foreign, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10']) {
        expect(await repository.replacePlan(ana, pet, plan({ manana: [own, bad] }))).toEqual({
          replaced: false,
          reason: 'exercise_not_found',
        });
      }
      const current = await repository.getPlan(ana, pet);
      expect(current?.shifts.map((s) => s.items.length)).toEqual([1, 0, 0, 0]);
      expect(current?.shifts[3]?.enabled).toBe(false);
    });

    it('quitar un ejercicio del plan no borra sus registros de entrenamiento', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { exerciseId, levelId } = await createExercise(ana, 'Con registros');
      await repository.replacePlan(ana, pet, plan({ casa: [exerciseId] }));
      await pool.query(
        `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, shift, trained_on, score)
         VALUES ($1, $2, $3, $4, 'casa', current_date, 3)`,
        [ana, pet, exerciseId, levelId],
      );

      await repository.replacePlan(ana, pet, plan());
      expect(await idsOf(ana, pet, 'casa')).toEqual([]);
      expect(await countRows('training_logs', pet)).toBe(1);
    });

    it('reemplazos simultáneos de la misma mascota se serializan: ninguno falla y el resultado es uno de ellos', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const ids = await Promise.all(
        ['A', 'B', 'C'].map(async (name) => (await createExercise(ana, name)).exerciseId),
      );
      const [a, b, c] = ids as [string, string, string];
      const candidates = [[a, b, c], [c, b, a], [b], [a, c], []];

      const results = await Promise.all(
        candidates.map((list) => repository.replacePlan(ana, pet, plan({ casa: list }))),
      );
      expect(results.every((r) => r.replaced)).toBe(true);

      const final = await idsOf(ana, pet, 'casa');
      expect(candidates).toContainEqual(final);
      const positions = (
        await pool.query<{ position: number }>(
          'SELECT position FROM pet_plan_items WHERE pet_id = $1 ORDER BY position',
          [pet],
        )
      ).rows.map((row) => row.position);
      expect(positions).toEqual((final ?? []).map((_, index) => index));
    });
  });

  describe('getDay', () => {
    const DAY = '2026-10-15';
    const OTHER_DAY = '2026-10-14';

    // Registro insertado directamente; `createdAt` fija el orden de los que ya no están en el plan.
    const insertLog = async (
      userId: string,
      petId: string,
      exercise: { exerciseId: string; levelId: string },
      options: { shift: TrainingShift | null; date?: string; createdAt?: string; score?: number },
    ): Promise<string> =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO training_logs
             (user_id, pet_id, exercise_id, level_id, shift, trained_on, score, created_at)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7, COALESCE($8::timestamptz, now()))
           RETURNING id`,
          [
            userId,
            petId,
            exercise.exerciseId,
            exercise.levelId,
            options.shift,
            options.date ?? DAY,
            options.score ?? 3,
            options.createdAt ?? null,
          ],
        )
      ).rows[0]?.id ?? '';

    const entriesOf = async (userId: string, petId: string, shift: TrainingShift) => {
      const day = await repository.getDay(userId, petId, DAY);
      return day?.shifts.find((s) => s.shift === shift)?.entries ?? [];
    };

    it('una mascota sin plan ni registros devuelve los cuatro turnos activos y vacíos', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana); // sin filas de turnos

      const day = await repository.getDay(ana, pet, DAY);
      expect(trainingDaySchema.safeParse(day).success).toBe(true);
      expect(day?.date).toBe(DAY);
      expect(day?.shifts.map((s) => [s.shift, s.enabled, s.entries.length])).toEqual([
        ['casa', true, 0],
        ['manana', true, 0],
        ['tarde', true, 0],
        ['noche', true, 0],
      ]);
      expect(day?.legacyLogs).toEqual([]);
    });

    it('una mascota ajena o inexistente da null', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const pet = await createPet(ana);

      expect(await repository.getDay(bea, pet, DAY)).toBeNull();
      expect(await repository.getDay(ana, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10', DAY)).toBeNull();
    });

    it('los ejercicios del plan aparecen por posición aunque no tengan registro (log null, sin ceros)', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      const b = await createExercise(ana, 'B');
      await repository.replacePlan(ana, pet, plan({ casa: [b.exerciseId, a.exerciseId] }));

      const entries = await entriesOf(ana, pet, 'casa');
      expect(entries.map((e) => [e.exercise.id, e.planned, e.log])).toEqual([
        [b.exerciseId, true, null],
        [a.exerciseId, true, null],
      ]);
      expect(entries.every((e) => e.suggestedLevelId === null)).toBe(true);
      expect(entries[0]?.exercise.levels).toHaveLength(1);
      // Consultar la vista no crea registros.
      expect(await countRows('training_logs', pet)).toBe(0);
    });

    it('adjunta el registro del día y turno, y no los de otra fecha u otro turno', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      await repository.replacePlan(ana, pet, plan({ casa: [a.exerciseId], tarde: [a.exerciseId] }));
      const mine = await insertLog(ana, pet, a, { shift: 'casa', score: 4 });
      await insertLog(ana, pet, a, { shift: 'casa', date: OTHER_DAY });

      const casa = await entriesOf(ana, pet, 'casa');
      expect(casa).toHaveLength(1);
      expect(casa[0]?.log).toMatchObject({ id: mine, shift: 'casa', score: 4, trainedOn: DAY });
      // El mismo ejercicio en otro turno, sin registro en ese turno: sin puntuar.
      expect((await entriesOf(ana, pet, 'tarde'))[0]?.log).toBeNull();
    });

    it('sugiere el último nivel usado por la mascota con el ejercicio, de cualquier fecha o turno', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      const second =
        (
          await pool.query<{ id: string }>(
            `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
           VALUES ($1, 'avanzado', 'Instrucciones', 'Criterio') RETURNING id`,
            [a.exerciseId],
          )
        ).rows[0]?.id ?? '';
      await repository.replacePlan(ana, pet, plan({ casa: [a.exerciseId] }));
      await insertLog(ana, pet, a, { shift: 'noche', date: '2026-10-01' });
      await insertLog(
        ana,
        pet,
        { exerciseId: a.exerciseId, levelId: second },
        {
          shift: null,
          date: '2026-10-10',
        },
      );

      const [entry] = await entriesOf(ana, pet, 'casa');
      expect(entry?.suggestedLevelId).toBe(second);
      expect(entry?.log).toBeNull();
    });

    it('un ejercicio que ya no está en el plan aparece después, por created_at e id, sin duplicarse', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const planned = await createExercise(ana, 'En plan');
      const removedLate = await createExercise(ana, 'Quitado tarde');
      const removedEarly = await createExercise(ana, 'Quitado pronto');
      await repository.replacePlan(
        ana,
        pet,
        plan({ casa: [removedLate.exerciseId, planned.exerciseId, removedEarly.exerciseId] }),
      );
      await insertLog(ana, pet, removedLate, { shift: 'casa', createdAt: '2026-10-15T12:00:00Z' });
      await insertLog(ana, pet, removedEarly, { shift: 'casa', createdAt: '2026-10-15T08:00:00Z' });
      await insertLog(ana, pet, planned, { shift: 'casa', createdAt: '2026-10-15T07:00:00Z' });
      await repository.replacePlan(ana, pet, plan({ casa: [planned.exerciseId] }));

      const entries = await entriesOf(ana, pet, 'casa');
      expect(entries.map((e) => [e.exercise.id, e.planned])).toEqual([
        [planned.exerciseId, true],
        [removedEarly.exerciseId, false],
        [removedLate.exerciseId, false],
      ]);
      expect(new Set(entries.map((e) => e.exercise.id)).size).toBe(entries.length);
      expect(entries.every((e) => e.log !== null)).toBe(true);
    });

    it('con la misma hora de creación, los fuera de plan se desempatan por id', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const first = await createExercise(ana, 'Uno');
      const second = await createExercise(ana, 'Dos');
      const ids = await Promise.all(
        [first, second].map((exercise) =>
          insertLog(ana, pet, exercise, { shift: 'manana', createdAt: '2026-10-15T09:00:00Z' }),
        ),
      );

      const entries = await entriesOf(ana, pet, 'manana');
      expect(entries.map((e) => e.log?.id)).toEqual([...ids].sort());
    });

    it('quitar un ejercicio del plan no elimina su registro: sigue visible fuera de plan', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      await repository.replacePlan(ana, pet, plan({ noche: [a.exerciseId] }));
      const logId = await insertLog(ana, pet, a, { shift: 'noche' });

      await repository.replacePlan(ana, pet, plan());
      const [entry] = await entriesOf(ana, pet, 'noche');
      expect(entry).toMatchObject({ planned: false, log: { id: logId } });
      expect(await countRows('training_logs', pet)).toBe(1);
    });

    it('un ejercicio en el plan de un turno y fuera del de otro sale una vez en cada uno', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      await repository.replacePlan(ana, pet, plan({ casa: [a.exerciseId] }));
      await insertLog(ana, pet, a, { shift: 'casa' });
      await insertLog(ana, pet, a, { shift: 'tarde' });

      const day = await repository.getDay(ana, pet, DAY);
      expect(day?.shifts.map((s) => s.entries.map((e) => e.planned))).toEqual([
        [true],
        [],
        [false],
        [],
      ]);
    });

    it('un turno desactivado se devuelve con su plan y sus registros', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      await repository.replacePlan(ana, pet, plan({ tarde: [a.exerciseId] }, ['tarde']));
      const logId = await insertLog(ana, pet, a, { shift: 'tarde' });

      const day = await repository.getDay(ana, pet, DAY);
      const tarde = day?.shifts.find((s) => s.shift === 'tarde');
      expect(tarde?.enabled).toBe(false);
      expect(tarde?.entries).toHaveLength(1);
      expect(tarde?.entries[0]?.log?.id).toBe(logId);
    });

    it('los registros sin turno van solo a legacyLogs, por created_at e id, y no entran en ningún turno', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      await repository.replacePlan(ana, pet, plan({ casa: [a.exerciseId] }));
      const late = await insertLog(ana, pet, a, { shift: null, createdAt: '2026-10-15T12:00:00Z' });
      const early = await insertLog(ana, pet, a, {
        shift: null,
        createdAt: '2026-10-15T08:00:00Z',
      });
      await insertLog(ana, pet, a, { shift: null, date: OTHER_DAY });

      const day = await repository.getDay(ana, pet, DAY);
      expect(day?.legacyLogs.map((l) => [l.id, l.shift])).toEqual([
        [early, null],
        [late, null],
      ]);
      // El ejercicio del plan sigue sin puntuar: un registro sin turno no cuenta como puntuación.
      expect(day?.shifts[0]?.entries[0]?.log).toBeNull();
      expect(day?.shifts.flatMap((s) => s.entries).every((e) => e.log?.shift !== null)).toBe(true);
    });

    it('nunca mezcla datos de otra mascota ni de otra persona', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const luna = await createPet(ana, 'Luna');
      const rocky = await createPet(ana, 'Rocky');
      const a = await createExercise(ana, 'A');
      const global = await createGlobalExercise('Sentado');
      await repository.replacePlan(ana, luna, plan({ casa: [a.exerciseId] }));
      await repository.replacePlan(ana, rocky, plan({ casa: [global] }));
      await insertLog(ana, rocky, a, { shift: 'casa' });
      const beaPet = await createPet(bea, 'De Bea');
      const beasExercise = await createExercise(bea, 'De Bea');
      await insertLog(bea, beaPet, beasExercise, { shift: 'casa' });
      await insertLog(bea, beaPet, beasExercise, { shift: null });

      const day = await repository.getDay(ana, luna, DAY);
      expect(day?.shifts[0]?.entries.map((e) => [e.exercise.id, e.log])).toEqual([
        [a.exerciseId, null],
      ]);
      expect(day?.legacyLogs).toEqual([]);
      expect(JSON.stringify(day)).not.toContain(beaPet);
      expect(JSON.stringify(day)).not.toContain(beasExercise.exerciseId);
    });

    it('admite cualquier fecha, también anterior a 30 días (solo consulta)', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      await repository.replacePlan(ana, pet, plan({ casa: [a.exerciseId] }));
      const logId = await insertLog(ana, pet, a, { shift: 'casa', date: '2020-02-29' });

      const day = await repository.getDay(ana, pet, '2020-02-29');
      expect(day?.date).toBe('2020-02-29');
      expect(day?.shifts[0]?.entries[0]?.log?.id).toBe(logId);
    });
  });
});
