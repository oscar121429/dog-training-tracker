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
import { createTrainingLogRepository } from '../trainingLogs/trainingLogRepository.js';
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

  const ALL_SHIFTS = ['casa', 'manana', 'tarde', 'noche'] as const;

  // Plan común: una sola lista de ejercicios (su orden es el orden de los cuatro turnos) y el estado de
  // cada turno; `disabled` son los turnos desactivados.
  const commonPlan = (
    exerciseIds: string[] = [],
    disabled: TrainingShift[] = [],
  ): TrainingPlanData => ({
    exerciseIds,
    shifts: ALL_SHIFTS.map((shift) => ({ shift, enabled: !disabled.includes(shift) })),
  });

  // COMPATIBILIDAD, solo para los tests de `getDay` de más abajo: se escribieron con una lista por turno
  // y se adaptarán con la Tarea 3B (vista diaria sobre el plan común). Aquí se limita a aplanar esas
  // listas en una sola, sin repetidos y en el orden casa, mañana, tarde, noche.
  const plan = (
    lists: Partial<Record<TrainingShift, string[]>> = {},
    disabled: TrainingShift[] = [],
  ): TrainingPlanData =>
    commonPlan([...new Set(ALL_SHIFTS.flatMap((shift) => lists[shift] ?? []))], disabled);

  const idsOf = async (userId: string, petId: string) => {
    const current = await repository.getPlan(userId, petId);
    return current?.items.map((i) => i.exercise.id);
  };

  const enabledOf = async (userId: string, petId: string) => {
    const current = await repository.getPlan(userId, petId);
    return current?.shifts.map((s) => s.enabled);
  };

  const countRows = async (table: string, petId: string): Promise<number> =>
    (
      await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE pet_id = $1`, [
        petId,
      ])
    ).rows[0]?.n ?? 0;

  const positionsOf = async (petId: string): Promise<number[]> =>
    (
      await pool.query<{ position: number }>(
        'SELECT position FROM pet_plan_items WHERE pet_id = $1 ORDER BY position',
        [petId],
      )
    ).rows.map((row) => row.position);

  // Ejercicios personalizados, cada uno con su nivel (el contrato exige al menos uno).
  const createCustomExercises = async (userId: string, count: number): Promise<string[]> => {
    const created = await pool.query<{ id: string }>(
      `INSERT INTO exercises (user_id, category, name)
       SELECT $1, 'obediencia', 'Ejercicio ' || g FROM generate_series(1, $2::int) g RETURNING id`,
      [userId, count],
    );
    const ids = created.rows.map((row) => row.id);
    await pool.query(
      `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
       SELECT id, 'facil', 'Instrucciones', 'Criterio' FROM unnest($1::uuid[]) AS id`,
      [ids],
    );
    return ids;
  };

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
    it('plan vacío: los cuatro turnos activos y ninguna lista, aunque no existan sus filas', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);

      const current = await repository.getPlan(ana, pet);
      expect(trainingPlanSchema.safeParse(current).success).toBe(true);
      expect(current).toEqual({
        shifts: [
          { shift: 'casa', enabled: true },
          { shift: 'manana', enabled: true },
          { shift: 'tarde', enabled: true },
          { shift: 'noche', enabled: true },
        ],
        items: [],
      });
    });

    it('una mascota ajena o inexistente da null', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const pet = await createPet(ana);

      expect(await repository.getPlan(bea, pet)).toBeNull();
      expect(await repository.getPlan(ana, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10')).toBeNull();
    });

    it('devuelve una sola lista común ordenada por posición, con los ejercicios y sus niveles', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const custom = await createExercise(ana, 'Propio');
      const global = await createGlobalExercise('Sentado');
      // Insertados desordenados: el resultado va por posición, no por inserción.
      for (const [exerciseId, position] of [
        [global, 1],
        [custom.exerciseId, 0],
      ] as const) {
        await pool.query(
          `INSERT INTO pet_plan_items (user_id, pet_id, exercise_id, position) VALUES ($1, $2, $3, $4)`,
          [ana, pet, exerciseId, position],
        );
      }

      const current = await repository.getPlan(ana, pet);
      expect(trainingPlanSchema.safeParse(current).success).toBe(true);
      expect(current?.items.map((i) => [i.position, i.exercise.id])).toEqual([
        [0, custom.exerciseId],
        [1, global],
      ]);
      expect(current?.items[0]?.exercise).toMatchObject({
        scope: 'custom',
        levels: [{ difficulty: 'facil' }],
      });
      expect(current?.items[1]?.exercise.scope).toBe('global');
      for (const shift of current?.shifts ?? []) expect(shift).not.toHaveProperty('items');
    });

    it('los cuatro estados son independientes: cada combinación se devuelve tal cual', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = (await createExercise(ana, 'A')).exerciseId;
      await pool.query(
        `INSERT INTO pet_plan_items (user_id, pet_id, exercise_id, position) VALUES ($1, $2, $3, 0)`,
        [ana, pet, a],
      );
      const states = { casa: false, manana: true, tarde: false, noche: true };
      for (const shift of ALL_SHIFTS) {
        await pool.query(
          `INSERT INTO pet_training_shifts (pet_id, user_id, shift, enabled) VALUES ($1, $2, $3, $4)`,
          [pet, ana, shift, states[shift]],
        );
      }

      const current = await repository.getPlan(ana, pet);
      expect(current?.shifts.map((s) => [s.shift, s.enabled])).toEqual([
        ['casa', false],
        ['manana', true],
        ['tarde', false],
        ['noche', true],
      ]);
      // Un turno desactivado no oculta ejercicios: la lista es la misma.
      expect(current?.items).toHaveLength(1);
    });

    it('con algún turno sin fila, ese turno cuenta como activo', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      await pool.query(
        `INSERT INTO pet_training_shifts (pet_id, user_id, shift, enabled) VALUES ($1, $2, 'tarde', false)`,
        [pet, ana],
      );
      expect(await enabledOf(ana, pet)).toEqual([true, true, false, true]);
    });

    it('no incluye ejercicios privados de otra persona ni mezcla planes de otras mascotas', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const pet = await createPet(ana);
      const other = await createPet(ana, 'Rocky');
      const own = (await createExercise(ana, 'Propio')).exerciseId;
      const foreign = (await createExercise(bea, 'Ajeno')).exerciseId;
      const insert = (petId: string, exerciseId: string, position: number, userId = ana) =>
        pool.query(
          `INSERT INTO pet_plan_items (user_id, pet_id, exercise_id, position) VALUES ($1, $2, $3, $4)`,
          [userId, petId, exerciseId, position],
        );
      await insert(pet, own, 0);
      await insert(pet, foreign, 1); // dato corrupto: no accesible para Ana
      await insert(other, own, 0);

      expect(await idsOf(ana, pet)).toEqual([own]);
      expect(await idsOf(ana, other)).toEqual([own]);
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
        commonPlan([b, a.exerciseId], ['tarde']),
      );

      expect(result.replaced).toBe(true);
      if (!result.replaced) return;
      expect(trainingPlanSchema.safeParse(result.plan).success).toBe(true);
      expect(result.plan.shifts.map((s) => s.enabled)).toEqual([true, true, false, true]);
      expect(result.plan.items.map((i) => [i.position, i.exercise.id])).toEqual([
        [0, b],
        [1, a.exerciseId],
      ]);
      expect(result.plan.items[0]?.exercise).toMatchObject({
        scope: 'global',
        levels: [{ difficulty: 'facil' }],
      });
      expect(await countRows('pet_training_shifts', pet)).toBe(4);
      // Lo mismo que devuelve getPlan.
      expect(await repository.getPlan(ana, pet)).toEqual(result.plan);
    });

    it('guarda UNA fila por ejercicio, no cuatro copias', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const ids = await createCustomExercises(ana, 5);

      await repository.replacePlan(ana, pet, commonPlan(ids));
      expect(await countRows('pet_plan_items', pet)).toBe(5);
      expect(await positionsOf(pet)).toEqual([0, 1, 2, 3, 4]);
    });

    it('añadir ejercicios: al final o al principio, y los que se conservan mantienen su id', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const [a = '', b = '', c = ''] = await createCustomExercises(ana, 3);

      const first = await repository.replacePlan(ana, pet, commonPlan([a]));
      const idOfA = first.replaced ? first.plan.items[0]?.id : undefined;
      expect(idOfA).toBeDefined();

      await repository.replacePlan(ana, pet, commonPlan([a, b]));
      expect(await idsOf(ana, pet)).toEqual([a, b]);
      await repository.replacePlan(ana, pet, commonPlan([c, a, b]));
      expect(await idsOf(ana, pet)).toEqual([c, a, b]);

      const again = await repository.getPlan(ana, pet);
      expect(again?.items.find((i) => i.exercise.id === a)?.id).toBe(idOfA);
      expect(await positionsOf(pet)).toEqual([0, 1, 2]);
    });

    it('eliminar ejercicios: lo que no figura se quita del plan completo y el resto se renumera', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const [a = '', b = '', c = ''] = await createCustomExercises(ana, 3);

      await repository.replacePlan(ana, pet, commonPlan([a, b, c]));
      await repository.replacePlan(ana, pet, commonPlan([a, c]));
      expect(await idsOf(ana, pet)).toEqual([a, c]);
      expect(await positionsOf(pet)).toEqual([0, 1]);
      expect(await countRows('pet_plan_items', pet)).toBe(2);

      await repository.replacePlan(ana, pet, commonPlan());
      expect(await countRows('pet_plan_items', pet)).toBe(0);
      expect((await repository.getPlan(ana, pet))?.items).toEqual([]);
    });

    it('reordenar: permutar posiciones es válido (la unicidad diferible se comprueba al confirmar)', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const [a = '', b = '', c = '', d = ''] = await createCustomExercises(ana, 4);

      await repository.replacePlan(ana, pet, commonPlan([a, b, c, d]));
      await repository.replacePlan(ana, pet, commonPlan([d, c, b, a]));
      expect(await idsOf(ana, pet)).toEqual([d, c, b, a]);
      await repository.replacePlan(ana, pet, commonPlan([b, a, d, c]));
      expect(await idsOf(ana, pet)).toEqual([b, a, d, c]);
      expect(await positionsOf(pet)).toEqual([0, 1, 2, 3]);
    });

    it('reordenar y quitar a la vez no choca con las posiciones antiguas', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const [a = '', b = '', c = '', d = ''] = await createCustomExercises(ana, 4);
      await repository.replacePlan(ana, pet, commonPlan([a, b, c]));
      // d ocupa la posición 0 (antes de a), b pasa a la 1 y c a la 2; a se quita.
      await repository.replacePlan(ana, pet, commonPlan([d, b, c]));
      expect(await idsOf(ana, pet)).toEqual([d, b, c]);
      expect(await positionsOf(pet)).toEqual([0, 1, 2]);
    });

    it('cambiar los estados de activación no toca la lista y cada turno es independiente', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const [a = '', b = ''] = await createCustomExercises(ana, 2);

      await repository.replacePlan(ana, pet, commonPlan([a, b]));
      for (const disabled of [['noche'], ['casa', 'tarde'], [], ['manana']] as TrainingShift[][]) {
        await repository.replacePlan(ana, pet, commonPlan([a, b], disabled));
        expect(await enabledOf(ana, pet)).toEqual(ALL_SHIFTS.map((s) => !disabled.includes(s)));
        expect(await idsOf(ana, pet)).toEqual([a, b]);
      }
    });

    it('todos los turnos desactivados: el plan se conserva y al reactivarlos vuelve igual', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const [a = '', b = '', c = ''] = await createCustomExercises(ana, 3);

      await repository.replacePlan(ana, pet, commonPlan([c, a, b]));
      const before = await repository.getPlan(ana, pet);
      await repository.replacePlan(ana, pet, commonPlan([c, a, b], [...ALL_SHIFTS]));
      expect(await enabledOf(ana, pet)).toEqual([false, false, false, false]);
      expect(await idsOf(ana, pet)).toEqual([c, a, b]);

      await repository.replacePlan(ana, pet, commonPlan([c, a, b]));
      expect(await repository.getPlan(ana, pet)).toEqual(before);
    });

    it('solo cambia updated_at del turno cuyo estado cambia', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      await repository.replacePlan(ana, pet, commonPlan());
      const stamps = async () =>
        (
          await pool.query<{ shift: string; updated_at: Date }>(
            'SELECT shift, updated_at FROM pet_training_shifts WHERE pet_id = $1 ORDER BY shift',
            [pet],
          )
        ).rows.map((row) => [row.shift, row.updated_at.getTime()] as const);
      const before = await stamps();

      await new Promise((resolve) => setTimeout(resolve, 20));
      await repository.replacePlan(ana, pet, commonPlan([], ['manana']));
      const after = await stamps();

      for (const [shift, stamp] of before) {
        const now = after.find(([s]) => s === shift)?.[1];
        if (shift === 'manana') expect(now).toBeGreaterThan(stamp);
        else expect(now).toBe(stamp);
      }
    });

    it('admite 30 ejercicios y la base de datos rechaza el 31 sin cambiar nada (ni el plan ni los estados)', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const ids = await createCustomExercises(ana, 31);

      const full = await repository.replacePlan(ana, pet, commonPlan(ids.slice(0, 30)));
      expect(full.replaced).toBe(true);
      expect(await idsOf(ana, pet)).toHaveLength(30);

      // El repositorio no valida el máximo (lo hace el esquema compartido): aquí actúa la restricción de
      // la base de datos y la transacción se deshace entera, también el cambio de estados.
      await expect(
        repository.replacePlan(ana, pet, commonPlan(ids, ['noche', 'tarde'])),
      ).rejects.toThrow();
      expect(await idsOf(ana, pet)).toEqual(ids.slice(0, 30));
      expect(await enabledOf(ana, pet)).toEqual([true, true, true, true]);
    });

    it('el máximo es por mascota y no se multiplica por turno', async () => {
      const ana = await createUser('ana@example.com');
      const ids = await createCustomExercises(ana, 30);
      for (const name of ['Luna', 'Rocky']) {
        const pet = await createPet(ana, name);
        expect((await repository.replacePlan(ana, pet, commonPlan(ids))).replaced).toBe(true);
        expect(await countRows('pet_plan_items', pet)).toBe(30);
      }
    });

    it('ejercicios repetidos: se rechazan y no cambia nada (el esquema compartido ya los filtra antes)', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const [a = '', b = ''] = await createCustomExercises(ana, 2);
      await repository.replacePlan(ana, pet, commonPlan([a]));

      await expect(
        repository.replacePlan(ana, pet, commonPlan([b, b], ['casa'])),
      ).rejects.toThrow();
      expect(await idsOf(ana, pet)).toEqual([a]);
      expect(await enabledOf(ana, pet)).toEqual([true, true, true, true]);
    });

    it('una mascota ajena o inexistente no se modifica', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const pet = await createPet(ana);
      const a = (await createExercise(ana, 'A')).exerciseId;
      const beas = (await createExercise(bea, 'B')).exerciseId;
      await repository.replacePlan(ana, pet, commonPlan([a]));

      expect(await repository.replacePlan(bea, pet, commonPlan([beas], ['casa']))).toEqual({
        replaced: false,
        reason: 'pet_not_found',
      });
      expect(
        await repository.replacePlan(ana, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10', commonPlan()),
      ).toEqual({ replaced: false, reason: 'pet_not_found' });
      expect(await idsOf(ana, pet)).toEqual([a]);
      expect(await enabledOf(ana, pet)).toEqual([true, true, true, true]);
    });

    it('un ejercicio de otra persona o inexistente se rechaza sin cambiar nada (ni los estados)', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const pet = await createPet(ana);
      const own = (await createExercise(ana, 'Propio')).exerciseId;
      const foreign = (await createExercise(bea, 'Ajeno')).exerciseId;
      await repository.replacePlan(ana, pet, commonPlan([own], ['noche']));

      for (const bad of [foreign, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10']) {
        expect(await repository.replacePlan(ana, pet, commonPlan([own, bad], ['casa']))).toEqual({
          replaced: false,
          reason: 'exercise_not_found',
        });
      }
      expect(await idsOf(ana, pet)).toEqual([own]);
      expect(await enabledOf(ana, pet)).toEqual([true, true, true, false]);
    });

    it('el plan de una mascota no afecta al de otra, aunque compartan ejercicios', async () => {
      const ana = await createUser('ana@example.com');
      const luna = await createPet(ana, 'Luna');
      const rocky = await createPet(ana, 'Rocky');
      const [a = '', b = ''] = await createCustomExercises(ana, 2);

      await repository.replacePlan(ana, luna, commonPlan([a, b]));
      await repository.replacePlan(ana, rocky, commonPlan([b], ['casa']));
      await repository.replacePlan(ana, rocky, commonPlan([]));

      expect(await idsOf(ana, luna)).toEqual([a, b]);
      expect(await idsOf(ana, rocky)).toEqual([]);
      expect(await enabledOf(ana, luna)).toEqual([true, true, true, true]);
    });

    it('quitar un ejercicio del plan no borra sus registros de entrenamiento', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { exerciseId, levelId } = await createExercise(ana, 'Con registros');
      await repository.replacePlan(ana, pet, commonPlan([exerciseId]));
      for (const shift of ['casa', 'noche', null]) {
        await pool.query(
          `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, shift, trained_on, score)
           VALUES ($1, $2, $3, $4, $5, current_date, 3)`,
          [ana, pet, exerciseId, levelId, shift],
        );
      }

      await repository.replacePlan(ana, pet, commonPlan());
      expect(await idsOf(ana, pet)).toEqual([]);
      expect(await countRows('training_logs', pet)).toBe(3);
    });

    it('desactivar turnos no toca los registros históricos de ningún turno', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const { exerciseId, levelId } = await createExercise(ana, 'Con registros');
      await repository.replacePlan(ana, pet, commonPlan([exerciseId]));
      await pool.query(
        `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, shift, trained_on, score)
         VALUES ($1, $2, $3, $4, 'noche', current_date, 4)`,
        [ana, pet, exerciseId, levelId],
      );
      await repository.replacePlan(ana, pet, commonPlan([exerciseId], [...ALL_SHIFTS]));
      expect(await countRows('training_logs', pet)).toBe(1);
    });

    describe('restricciones de la base de datos', () => {
      it('rechaza una posición repetida, una posición fuera de 0..29 y un ejercicio repetido', async () => {
        const ana = await createUser('ana@example.com');
        const pet = await createPet(ana);
        const [a = '', b = ''] = await createCustomExercises(ana, 2);
        const insert = (exerciseId: string, position: number) =>
          pool.query(
            `INSERT INTO pet_plan_items (user_id, pet_id, exercise_id, position) VALUES ($1, $2, $3, $4)`,
            [ana, pet, exerciseId, position],
          );
        await insert(a, 0);
        await expect(insert(b, 0)).rejects.toThrow();
        await expect(insert(b, 30)).rejects.toThrow();
        await expect(insert(b, -1)).rejects.toThrow();
        await expect(insert(a, 5)).rejects.toThrow();
        expect(await countRows('pet_plan_items', pet)).toBe(1);
      });
    });

    describe('concurrencia', () => {
      it('reemplazos simultáneos de la misma mascota se serializan: ninguno falla y gana un plan completo', async () => {
        const ana = await createUser('ana@example.com');
        const pet = await createPet(ana);
        const [a = '', b = '', c = ''] = await createCustomExercises(ana, 3);
        // Cada candidato une una lista con un conjunto de turnos desactivados: el resultado final debe ser
        // uno de ellos entero, nunca la lista de uno y los estados de otro.
        const candidates: Array<[string[], TrainingShift[]]> = [
          [[a, b, c], []],
          [[c, b, a], ['casa']],
          [[b], ['manana', 'tarde']],
          [[a, c], ['noche']],
          [[], [...ALL_SHIFTS]],
        ];

        const results = await Promise.all(
          candidates.map(([list, disabled]) =>
            repository.replacePlan(ana, pet, commonPlan(list, disabled)),
          ),
        );
        expect(results.every((r) => r.replaced)).toBe(true);

        const finalList = (await idsOf(ana, pet)) ?? [];
        const finalEnabled = await enabledOf(ana, pet);
        const matches = candidates.some(
          ([list, disabled]) =>
            JSON.stringify(list) === JSON.stringify(finalList) &&
            JSON.stringify(ALL_SHIFTS.map((s) => !disabled.includes(s))) ===
              JSON.stringify(finalEnabled),
        );
        expect(matches).toBe(true);
        expect(await positionsOf(pet)).toEqual(finalList.map((_, index) => index));
        expect(await countRows('pet_plan_items', pet)).toBe(finalList.length);
      });

      it('reordenaciones simultáneas (permutaciones) no violan la unicidad de posiciones', async () => {
        const ana = await createUser('ana@example.com');
        const pet = await createPet(ana);
        const ids = await createCustomExercises(ana, 6);
        await repository.replacePlan(ana, pet, commonPlan(ids));
        const permutations = [
          [...ids].reverse(),
          [...ids.slice(3), ...ids.slice(0, 3)],
          [ids[1] ?? '', ids[0] ?? '', ...ids.slice(2)],
          [...ids],
        ];
        const results = await Promise.all(
          permutations.map((list) => repository.replacePlan(ana, pet, commonPlan(list))),
        );
        expect(results.every((r) => r.replaced)).toBe(true);
        expect(permutations).toContainEqual(await idsOf(ana, pet));
        expect(await positionsOf(pet)).toEqual([0, 1, 2, 3, 4, 5]);
      });

      it('lecturas durante los reemplazos siempre ven un plan completo y coherente', async () => {
        const ana = await createUser('ana@example.com');
        const pet = await createPet(ana);
        const ids = await createCustomExercises(ana, 4);
        const writes = Array.from({ length: 6 }, (_, i) =>
          repository.replacePlan(ana, pet, commonPlan(i % 2 === 0 ? ids : ids.slice(0, 2))),
        );
        const reads = Array.from({ length: 12 }, () => repository.getPlan(ana, pet));
        const [, observed] = await Promise.all([Promise.all(writes), Promise.all(reads)]);
        for (const seen of observed) {
          const parsed = trainingPlanSchema.safeParse(seen);
          expect(parsed.error?.issues).toBeUndefined();
          const count = seen?.items.length ?? 0;
          expect([0, 2, 4]).toContain(count);
        }
      });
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

    it('un ejercicio del plan común sale una sola vez en cada turno, aunque tenga registros en varios', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      await repository.replacePlan(ana, pet, plan({ casa: [a.exerciseId] }));
      await insertLog(ana, pet, a, { shift: 'casa' });
      await insertLog(ana, pet, a, { shift: 'tarde' });

      const day = await repository.getDay(ana, pet, DAY);
      expect(day?.shifts.map((s) => s.entries.map((e) => e.planned))).toEqual([
        [true],
        [true],
        [true],
        [true],
      ]);
      // Solo los turnos puntuados traen registro; las puntuaciones son independientes por turno.
      expect(day?.shifts.map((s) => s.entries[0]?.log?.shift ?? null)).toEqual([
        'casa',
        null,
        'tarde',
        null,
      ]);
    });

    it('los cuatro turnos reciben los mismos ejercicios y en el mismo orden común', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      const b = await createExercise(ana, 'B');
      const c = await createExercise(ana, 'C');
      const ordered = [c.exerciseId, a.exerciseId, b.exerciseId];
      await repository.replacePlan(ana, pet, commonPlan(ordered));

      const day = await repository.getDay(ana, pet, DAY);
      expect(trainingDaySchema.safeParse(day).success).toBe(true);
      expect(day?.shifts.map((s) => s.shift)).toEqual(ALL_SHIFTS);
      for (const shift of day?.shifts ?? []) {
        expect(shift.entries.map((e) => e.exercise.id)).toEqual(ordered);
        expect(shift.entries.every((e) => e.planned && e.log === null)).toBe(true);
      }
      expect(await countRows('training_logs', pet)).toBe(0);
    });

    it('desactivar un turno conserva sus ejercicios, el mismo orden y los estados independientes', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      const b = await createExercise(ana, 'B');
      await repository.replacePlan(ana, pet, commonPlan([b.exerciseId, a.exerciseId], ['manana']));

      const day = await repository.getDay(ana, pet, DAY);
      expect(day?.shifts.map((s) => [s.shift, s.enabled])).toEqual([
        ['casa', true],
        ['manana', false],
        ['tarde', true],
        ['noche', true],
      ]);
      for (const shift of day?.shifts ?? []) {
        expect(shift.entries.map((e) => e.exercise.id)).toEqual([b.exerciseId, a.exerciseId]);
      }
    });

    it('un ejercicio retirado del plan con registros aparece fuera de plan solo en los turnos donde se puntuó', async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const kept = await createExercise(ana, 'Se queda');
      const removed = await createExercise(ana, 'Retirado');
      await repository.replacePlan(ana, pet, commonPlan([kept.exerciseId, removed.exerciseId]));
      const morningLog = await insertLog(ana, pet, removed, { shift: 'manana', score: 3 });
      await repository.replacePlan(ana, pet, commonPlan([kept.exerciseId]));

      const day = await repository.getDay(ana, pet, DAY);
      expect(day?.shifts.map((s) => s.entries.map((e) => [e.exercise.id, e.planned]))).toEqual([
        [[kept.exerciseId, true]],
        [
          [kept.exerciseId, true],
          [removed.exerciseId, false],
        ],
        [[kept.exerciseId, true]],
        [[kept.exerciseId, true]],
      ]);
      expect(day?.shifts[1]?.entries[1]?.log?.id).toBe(morningLog);
      expect(await countRows('training_logs', pet)).toBe(1);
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

  // deleteScore: quita la puntuación de UNA celda (mascota, ejercicio, fecha y turno) con las mismas
  // comprobaciones y el mismo orden que scoreExercise. El intervalo de fechas lo valida la ruta, no el
  // repositorio, así que aquí se usan fechas fijas.
  describe('deleteScore', () => {
    const DAY = '2026-10-15';
    const OTHER_DAY = '2026-10-14';
    const OLD_DAY = '2020-02-29';

    interface LogRow {
      id: string;
      exercise_id: string;
      shift: string | null;
      trained_on: string;
      score: number;
    }

    // Registro insertado directamente (con o sin turno); devuelve su id.
    const insertLog = async (
      userId: string,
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
            userId,
            petId,
            exercise.exerciseId,
            exercise.levelId,
            options.shift,
            options.date ?? DAY,
            options.score ?? 3,
          ],
        )
      ).rows[0]?.id ?? '';

    const rowsOf = async (petId: string): Promise<LogRow[]> =>
      (
        await pool.query<LogRow>(
          `SELECT id, exercise_id, shift, to_char(trained_on, 'YYYY-MM-DD') AS trained_on, score
           FROM training_logs WHERE pet_id = $1
           ORDER BY trained_on, shift NULLS FIRST, exercise_id, id`,
          [petId],
        )
      ).rows;

    const levelOf = async (exerciseId: string): Promise<string> =>
      (
        await pool.query<{ id: string }>('SELECT id FROM exercise_levels WHERE exercise_id = $1', [
          exerciseId,
        ])
      ).rows[0]?.id ?? '';

    // Ana con una mascota y dos ejercicios propios (A y B) en el plan común, con los cuatro turnos activos.
    const scenario = async () => {
      const ana = await createUser('ana@example.com');
      const pet = await createPet(ana);
      const a = await createExercise(ana, 'A');
      const b = await createExercise(ana, 'B');
      await repository.replacePlan(ana, pet, commonPlan([a.exerciseId, b.exerciseId]));
      return { ana, pet, a, b };
    };

    it('elimina la puntuación propia del turno, fecha y ejercicio indicados', async () => {
      const { ana, pet, a } = await scenario();
      await insertLog(ana, pet, a, { shift: 'manana', score: 4 });

      expect(await repository.deleteScore(ana, pet, DAY, 'manana', a.exerciseId)).toEqual({
        removed: true,
      });
      expect(await rowsOf(pet)).toEqual([]);
    });

    it('no elimina las puntuaciones de otros turnos del mismo ejercicio y fecha', async () => {
      const { ana, pet, a } = await scenario();
      for (const [index, shift] of ALL_SHIFTS.entries()) {
        await insertLog(ana, pet, a, { shift, score: index });
      }
      const before = await rowsOf(pet);

      expect(await repository.deleteScore(ana, pet, DAY, 'tarde', a.exerciseId)).toEqual({
        removed: true,
      });
      // Quedan exactamente las otras tres, sin cambios.
      expect(await rowsOf(pet)).toEqual(before.filter((row) => row.shift !== 'tarde'));
    });

    it('no elimina los registros históricos sin turno (shift NULL), que no cuentan como puntuación', async () => {
      const { ana, pet, a } = await scenario();
      await insertLog(ana, pet, a, { shift: null, score: 1 });
      await insertLog(ana, pet, a, { shift: null, score: 2 });
      await insertLog(ana, pet, a, { shift: 'manana', score: 4 });
      const legacyBefore = (await rowsOf(pet)).filter((row) => row.shift === null);
      expect(legacyBefore).toHaveLength(2);

      expect(await repository.deleteScore(ana, pet, DAY, 'manana', a.exerciseId)).toEqual({
        removed: true,
      });
      expect((await rowsOf(pet)).filter((row) => row.shift === null)).toEqual(legacyBefore);

      // Sin puntuación en el turno, los registros sin turno no se borran en su lugar.
      expect(await repository.deleteScore(ana, pet, DAY, 'manana', a.exerciseId)).toEqual({
        removed: false,
        reason: 'score_not_found',
      });
      expect((await rowsOf(pet)).filter((row) => row.shift === null)).toEqual(legacyBefore);
    });

    it('no elimina puntuaciones de otra fecha ni de otro ejercicio', async () => {
      const { ana, pet, a, b } = await scenario();
      await insertLog(ana, pet, a, { shift: 'manana', date: OTHER_DAY });
      await insertLog(ana, pet, a, { shift: 'manana', date: OLD_DAY });
      await insertLog(ana, pet, b, { shift: 'manana', date: DAY });
      await insertLog(ana, pet, a, { shift: 'manana', date: DAY });
      const before = await rowsOf(pet);

      expect(await repository.deleteScore(ana, pet, DAY, 'manana', a.exerciseId)).toEqual({
        removed: true,
      });
      const after = await rowsOf(pet);
      expect(after).toHaveLength(3);
      expect(after).toEqual(
        before.filter((row) => !(row.exercise_id === a.exerciseId && row.trained_on === DAY)),
      );
    });

    describe('reglas del plan y del turno', () => {
      it('un turno desactivado se rechaza (shift_disabled) y no borra nada; los demás turnos siguen funcionando', async () => {
        const { ana, pet, a } = await scenario();
        await insertLog(ana, pet, a, { shift: 'manana', score: 2 });
        await insertLog(ana, pet, a, { shift: 'tarde', score: 3 });
        await repository.replacePlan(ana, pet, commonPlan([a.exerciseId], ['manana']));
        const before = await rowsOf(pet);

        expect(await repository.deleteScore(ana, pet, DAY, 'manana', a.exerciseId)).toEqual({
          removed: false,
          reason: 'shift_disabled',
        });
        expect(await rowsOf(pet)).toEqual(before);

        expect(await repository.deleteScore(ana, pet, DAY, 'tarde', a.exerciseId)).toEqual({
          removed: true,
        });
        expect((await rowsOf(pet)).map((row) => row.shift)).toEqual(['manana']);
      });

      it('un ejercicio que ya no está en el plan se rechaza (exercise_not_in_plan) y su registro se conserva', async () => {
        const { ana, pet, a, b } = await scenario();
        await insertLog(ana, pet, a, { shift: 'manana', score: 2 });
        await repository.replacePlan(ana, pet, commonPlan([b.exerciseId]));
        const before = await rowsOf(pet);

        expect(await repository.deleteScore(ana, pet, DAY, 'manana', a.exerciseId)).toEqual({
          removed: false,
          reason: 'exercise_not_in_plan',
        });
        expect(await rowsOf(pet)).toEqual(before);
      });

      it('un ejercicio accesible que nunca estuvo en el plan también es exercise_not_in_plan', async () => {
        const { ana, pet } = await scenario();
        const never = await createExercise(ana, 'Nunca');
        expect(await repository.deleteScore(ana, pet, DAY, 'manana', never.exerciseId)).toEqual({
          removed: false,
          reason: 'exercise_not_in_plan',
        });
      });

      it('un turno desactivado se informa antes que un ejercicio fuera del plan', async () => {
        const { ana, pet, a } = await scenario();
        const outside = await createExercise(ana, 'Fuera');
        await repository.replacePlan(ana, pet, commonPlan([a.exerciseId], ['noche']));
        expect(await repository.deleteScore(ana, pet, DAY, 'noche', outside.exerciseId)).toEqual({
          removed: false,
          reason: 'shift_disabled',
        });
      });

      it('sin filas de turnos (mascota creada directamente) el turno cuenta como activo', async () => {
        const ana = await createUser('ana@example.com');
        const pet = await createPet(ana); // sin pet_training_shifts
        const a = await createExercise(ana, 'A');
        await repository.replacePlan(ana, pet, commonPlan([a.exerciseId]));
        await pool.query('DELETE FROM pet_training_shifts WHERE pet_id = $1', [pet]);
        await insertLog(ana, pet, a, { shift: 'casa' });

        expect(await repository.deleteScore(ana, pet, DAY, 'casa', a.exerciseId)).toEqual({
          removed: true,
        });
      });
    });

    it('devuelve score_not_found si no existe la puntuación y no escribe nada; repetirlo da el mismo resultado', async () => {
      const { ana, pet, a } = await scenario();
      const other = await insertLog(ana, pet, a, { shift: 'tarde' });

      for (let attempt = 0; attempt < 2; attempt += 1) {
        expect(await repository.deleteScore(ana, pet, DAY, 'manana', a.exerciseId)).toEqual({
          removed: false,
          reason: 'score_not_found',
        });
      }
      expect((await rowsOf(pet)).map((row) => row.id)).toEqual([other]);

      // Tras quitar una puntuación existente, quitarla otra vez ya no la encuentra.
      await insertLog(ana, pet, a, { shift: 'manana' });
      expect((await repository.deleteScore(ana, pet, DAY, 'manana', a.exerciseId)).removed).toBe(
        true,
      );
      expect(await repository.deleteScore(ana, pet, DAY, 'manana', a.exerciseId)).toEqual({
        removed: false,
        reason: 'score_not_found',
      });
    });

    describe('aislamiento entre personas', () => {
      it('los registros de otra persona permanecen intactos, también con el mismo ejercicio, fecha y turno', async () => {
        const ana = await createUser('ana@example.com');
        const bea = await createUser('bea@example.com');
        const anaPet = await createPet(ana);
        const beaPet = await createPet(bea, 'De Bea');
        const shared = await createGlobalExercise('Sentado');
        const level = await levelOf(shared);
        const exercise = { exerciseId: shared, levelId: level };
        await repository.replacePlan(ana, anaPet, commonPlan([shared]));
        await repository.replacePlan(bea, beaPet, commonPlan([shared]));
        await insertLog(ana, anaPet, exercise, { shift: 'manana', score: 1 });
        await insertLog(bea, beaPet, exercise, { shift: 'manana', score: 4 });
        await insertLog(bea, beaPet, exercise, { shift: null, score: 2 });
        const beaBefore = await rowsOf(beaPet);

        expect(await repository.deleteScore(ana, anaPet, DAY, 'manana', shared)).toEqual({
          removed: true,
        });
        expect(await rowsOf(anaPet)).toEqual([]);
        expect(await rowsOf(beaPet)).toEqual(beaBefore);
      });

      it('una mascota ajena o inexistente es pet_not_found y no borra nada', async () => {
        const ana = await createUser('ana@example.com');
        const bea = await createUser('bea@example.com');
        const anaPet = await createPet(ana);
        const a = await createExercise(ana, 'A');
        await repository.replacePlan(ana, anaPet, commonPlan([a.exerciseId]));
        await insertLog(ana, anaPet, a, { shift: 'manana' });
        const before = await rowsOf(anaPet);

        expect(await repository.deleteScore(bea, anaPet, DAY, 'manana', a.exerciseId)).toEqual({
          removed: false,
          reason: 'pet_not_found',
        });
        expect(
          await repository.deleteScore(
            ana,
            '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10',
            DAY,
            'manana',
            a.exerciseId,
          ),
        ).toEqual({ removed: false, reason: 'pet_not_found' });
        expect(await rowsOf(anaPet)).toEqual(before);
      });

      it('un ejercicio privado de otra persona o inexistente es exercise_not_found', async () => {
        const { ana, pet, a } = await scenario();
        const bea = await createUser('bea@example.com');
        const secret = await createExercise(bea, 'Secreto');
        await insertLog(ana, pet, a, { shift: 'manana' });
        const before = await rowsOf(pet);

        for (const exerciseId of [secret.exerciseId, '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10']) {
          expect(await repository.deleteScore(ana, pet, DAY, 'manana', exerciseId)).toEqual({
            removed: false,
            reason: 'exercise_not_found',
          });
        }
        expect(await rowsOf(pet)).toEqual(before);
      });
    });

    it('no modifica el plan ni los turnos', async () => {
      const { ana, pet, a } = await scenario();
      await repository.replacePlan(ana, pet, commonPlan([a.exerciseId], ['noche']));
      await insertLog(ana, pet, a, { shift: 'manana' });
      const planBefore = await repository.getPlan(ana, pet);

      await repository.deleteScore(ana, pet, DAY, 'manana', a.exerciseId);
      expect(await repository.getPlan(ana, pet)).toEqual(planBefore);
    });

    // El borrado libre del Historial (trainingLogRepository.delete) no depende de la fecha, del turno ni
    // del plan: es otra operación, que deleteScore no sustituye.
    it('el borrado general del Historial sigue eliminando cualquier registro propio, sea cual sea su fecha, turno o plan', async () => {
      const { ana, pet, a } = await scenario();
      const bea = await createUser('bea@example.com');
      const beaPet = await createPet(bea, 'De Bea');
      const beaExercise = await createExercise(bea, 'De Bea');
      const retired = await createExercise(ana, 'Retirado'); // nunca estuvo en el plan
      await repository.replacePlan(ana, pet, commonPlan([a.exerciseId], ['noche']));
      const history = createTrainingLogRepository(pool);

      const old = await insertLog(ana, pet, a, { shift: 'manana', date: OLD_DAY });
      const disabledShift = await insertLog(ana, pet, a, { shift: 'noche' });
      const notInPlan = await insertLog(ana, pet, retired, { shift: 'manana' });
      const legacy = await insertLog(ana, pet, a, { shift: null, date: OLD_DAY });
      const foreign = await insertLog(bea, beaPet, beaExercise, { shift: 'manana' });

      // deleteScore sí aplica las reglas de «Entrenar»...
      expect((await repository.deleteScore(ana, pet, DAY, 'noche', a.exerciseId)).removed).toBe(
        false,
      );
      expect(
        (await repository.deleteScore(ana, pet, DAY, 'manana', retired.exerciseId)).removed,
      ).toBe(false);
      // ...y el Historial borra todos los propios, pero nunca el ajeno.
      expect(await history.delete(ana, foreign)).toBe(false);
      for (const id of [old, disabledShift, notInPlan, legacy]) {
        expect(await history.delete(ana, id)).toBe(true);
      }
      expect(await rowsOf(pet)).toEqual([]);
      expect((await rowsOf(beaPet)).map((row) => row.id)).toEqual([foreign]);
    });
  });
});
