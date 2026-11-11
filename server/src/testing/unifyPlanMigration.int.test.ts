import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestPool, openTestPool } from './openTestPool.js';
import { restoreMigrations, revertWithLaterMigrations } from './migrationOrder.js';
import { resetTestDatabase } from './testDatabase.js';

const MIGRATION = '1793700000000_unify-plan-across-shifts';
const SHIFTS = ['casa', 'manana', 'tarde', 'noche'] as const;
type Shift = (typeof SHIFTS)[number];

// Pruebas contra PostgreSQL de pruebas (openTestPool exige una base *_test y comprueba
// current_database() antes de escribir). Cada prueba parte de la base vacía con la migración aplicada;
// las que necesitan datos con el esquema ANTIGUO (listas por turno) revierten antes la migración,
// insertan los datos y la vuelven a aplicar. Al terminar, la base queda con la migración aplicada.
// Cada aplicación o reversión de una migración tarda un par de segundos: algunas pruebas encadenan varias.
describe('migración unify-plan-across-shifts (PostgreSQL de pruebas)', { timeout: 60_000 }, () => {
  let pool: pg.Pool;

  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;

  const applied = async (): Promise<boolean> =>
    (await rows<{ name: string }>('SELECT name FROM pgmigrations')).some(
      (row) => row.name === MIGRATION,
    );

  // No dependen de que esta sea la última migración: «down» revierte antes las posteriores (p. ej. las
  // fotografías) y «up» aplica todo lo pendiente en orden y comprueba que no falta ninguna (ver migrationOrder.ts).
  const up = () => restoreMigrations(pool);
  const down = () => revertWithLaterMigrations(pool, MIGRATION);

  const insertUser = async (email = 'ana@example.com'): Promise<string> =>
    (
      await rows<{ id: string }>(
        `INSERT INTO users (email, password_hash, email_verified_at)
         VALUES ($1, 'hash', now()) RETURNING id`,
        [email],
      )
    )[0]?.id ?? '';

  const insertPet = async (userId: string, name = 'Luna'): Promise<string> =>
    (
      await rows<{ id: string }>('INSERT INTO pets (user_id, name) VALUES ($1, $2) RETURNING id', [
        userId,
        name,
      ])
    )[0]?.id ?? '';

  // Ejercicio personalizado con un nivel.
  const insertExercise = async (userId: string, name: string) => {
    const exerciseId =
      (
        await rows<{ id: string }>(
          `INSERT INTO exercises (user_id, category, name) VALUES ($1, 'obediencia', $2) RETURNING id`,
          [userId, name],
        )
      )[0]?.id ?? '';
    const levelId =
      (
        await rows<{ id: string }>(
          `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
           VALUES ($1, 'facil', 'i', 'c') RETURNING id`,
          [exerciseId],
        )
      )[0]?.id ?? '';
    return { exerciseId, levelId };
  };

  const insertExercises = async (userId: string, count: number, prefix = 'E') =>
    Promise.all(
      Array.from({ length: count }, (_, i) => insertExercise(userId, `${prefix}${i}`)),
    ).then((all) => all.map((e) => e.exerciseId));

  // Esquema ANTIGUO: una lista por turno (posición = índice).
  const insertShiftList = async (
    userId: string,
    petId: string,
    shift: Shift,
    exerciseIds: string[],
    positions: number[] = exerciseIds.map((_, i) => i),
  ): Promise<string[]> => {
    const ids: string[] = [];
    for (const [i, exerciseId] of exerciseIds.entries()) {
      const row = await rows<{ id: string }>(
        `INSERT INTO pet_plan_items (user_id, pet_id, shift, exercise_id, position)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [userId, petId, shift, exerciseId, positions[i]],
      );
      ids.push(row[0]?.id ?? '');
    }
    return ids;
  };

  // Esquema NUEVO: una lista común.
  const insertCommonList = async (userId: string, petId: string, exerciseIds: string[]) => {
    for (const [i, exerciseId] of exerciseIds.entries()) {
      await pool.query(
        `INSERT INTO pet_plan_items (user_id, pet_id, exercise_id, position)
         VALUES ($1, $2, $3, $4)`,
        [userId, petId, exerciseId, i],
      );
    }
  };

  const insertShiftStates = async (
    userId: string,
    petId: string,
    states: Record<Shift, boolean>,
  ) => {
    for (const shift of SHIFTS) {
      await pool.query(
        `INSERT INTO pet_training_shifts (pet_id, user_id, shift, enabled) VALUES ($1, $2, $3, $4)`,
        [petId, userId, shift, states[shift]],
      );
    }
  };

  // Registros del historial: con turno (varios turnos del mismo día y ejercicio) y sin turno.
  const insertLogs = async (userId: string, petId: string, exerciseId: string, levelId: string) => {
    for (const [shift, score] of [
      ['casa', 1],
      ['manana', 3],
      ['noche', 4],
      [null, 2],
    ] as const) {
      await pool.query(
        `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, shift, trained_on, score, notes)
         VALUES ($1, $2, $3, $4, $5, '2026-10-28', $6, $7)`,
        [userId, petId, exerciseId, levelId, shift, score, `nota ${shift ?? 'sin turno'}`],
      );
    }
  };

  const snapshot = (table: string, order: string) =>
    rows(`SELECT * FROM ${table} ORDER BY ${order}`);

  const commonList = async (petId: string) =>
    (
      await rows<{ exercise_id: string; position: number }>(
        'SELECT exercise_id, position FROM pet_plan_items WHERE pet_id = $1 ORDER BY position',
        [petId],
      )
    ).map((row) => [row.exercise_id, row.position] as const);

  const shiftColumnExists = async (): Promise<boolean> =>
    (
      await rows(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'pet_plan_items' AND column_name = 'shift'`,
      )
    ).length === 1;

  const constraints = async () =>
    rows<{ conname: string; contype: string; condeferrable: boolean; condeferred: boolean }>(
      `SELECT conname, contype, condeferrable, condeferred FROM pg_constraint
       WHERE conrelid = 'public.pet_plan_items'::regclass ORDER BY conname`,
    );

  beforeAll(async () => {
    pool = await openTestPool();
  });

  // Base vacía y migración aplicada (también tras una prueba que dejó la migración revertida o fallida).
  beforeEach(async () => {
    await resetTestDatabase(pool);
    await up();
  });

  afterAll(async () => {
    try {
      await resetTestDatabase(pool);
      await up();
    } finally {
      await closeTestPool(pool);
    }
  });

  describe('estructura tras aplicarla', () => {
    it('consta como aplicada y el plan ya no tiene columna shift', async () => {
      expect(await applied()).toBe(true);
      expect(await shiftColumnExists()).toBe(false);
    });

    it('tiene las restricciones nuevas (posición única por mascota, diferible) y no las de turno', async () => {
      const found = await constraints();
      const names = found.map((c) => c.conname);
      expect(names).toEqual(
        expect.arrayContaining([
          'pet_plan_items_pet_exercise_key',
          'pet_plan_items_pet_position_key',
          'pet_plan_items_position_check',
        ]),
      );
      expect(names).not.toContain('pet_plan_items_pet_shift_exercise_key');
      expect(names).not.toContain('pet_plan_items_pet_shift_position_key');
      expect(names).not.toContain('pet_plan_items_shift_check');
      const position = found.find((c) => c.conname === 'pet_plan_items_pet_position_key');
      expect(position).toMatchObject({ contype: 'u', condeferrable: true, condeferred: true });
      const indexes = (
        await rows<{ indexname: string }>(
          `SELECT indexname FROM pg_indexes WHERE tablename = 'pet_plan_items'`,
        )
      ).map((i) => i.indexname);
      expect(indexes).toContain('pet_plan_items_pet_position_idx');
      expect(indexes).not.toContain('pet_plan_items_pet_shift_position_idx');
    });
  });

  describe('límite de 30 ejercicios comunes', () => {
    it('admite 30 ejercicios, rechaza el 31 y una posición fuera de 0..29', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const exercises = await insertExercises(ana, 31);
      await insertCommonList(ana, pet, exercises.slice(0, 30));
      expect(await commonList(pet)).toHaveLength(30);

      await expect(
        pool.query(
          `INSERT INTO pet_plan_items (user_id, pet_id, exercise_id, position) VALUES ($1, $2, $3, 30)`,
          [ana, pet, exercises[30]],
        ),
      ).rejects.toThrow();
      // Una posición ya ocupada también se rechaza (al confirmar, porque es diferible).
      await expect(
        pool.query(
          `INSERT INTO pet_plan_items (user_id, pet_id, exercise_id, position) VALUES ($1, $2, $3, 0)`,
          [ana, pet, exercises[30]],
        ),
      ).rejects.toThrow();
      expect(await commonList(pet)).toHaveLength(30);
    });

    it('el límite es por mascota, no global', async () => {
      const ana = await insertUser();
      const exercises = await insertExercises(ana, 30);
      for (const name of ['Luna', 'Rex']) {
        const pet = await insertPet(ana, name);
        await insertCommonList(ana, pet, exercises);
        expect(await commonList(pet)).toHaveLength(30);
      }
    });

    it('un ejercicio no puede repetirse en el plan de una mascota, pero sí estar en el de otra', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const other = await insertPet(ana, 'Rex');
      const [a] = await insertExercises(ana, 1);
      await insertCommonList(ana, pet, [a ?? '']);
      await insertCommonList(ana, other, [a ?? '']);
      await expect(
        pool.query(
          `INSERT INTO pet_plan_items (user_id, pet_id, exercise_id, position) VALUES ($1, $2, $3, 5)`,
          [ana, pet, a],
        ),
      ).rejects.toThrow();
    });

    it('permite reordenar dentro de una transacción intercambiando posiciones (restricción diferible)', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = '', b = ''] = await insertExercises(ana, 2);
      await insertCommonList(ana, pet, [a, b]);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`UPDATE pet_plan_items SET position = 1 - position WHERE pet_id = $1`, [
          pet,
        ]);
        await client.query('COMMIT');
      } finally {
        client.release();
      }
      expect(await commonList(pet)).toEqual([
        [b, 0],
        [a, 1],
      ]);
    });
  });

  describe('up con datos del esquema antiguo', () => {
    // Pone la base en el esquema antiguo, ejecuta `setup` y aplica la migración.
    const migrateWith = async (setup: () => Promise<void>) => {
      await down();
      expect(await shiftColumnExists()).toBe(true);
      await setup();
      await up();
      expect(await applied()).toBe(true);
    };

    it('listas idénticas en los cuatro turnos: una sola fila por ejercicio y el mismo orden', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = '', b = '', c = ''] = await insertExercises(ana, 3);
      await migrateWith(async () => {
        for (const shift of SHIFTS) await insertShiftList(ana, pet, shift, [a, b, c]);
      });
      expect(await commonList(pet)).toEqual([
        [a, 0],
        [b, 1],
        [c, 2],
      ]);
    });

    it('listas distintas: unión sin duplicados ordenada por la posición mínima, con empate por turno', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = '', b = '', c = ''] = await insertExercises(ana, 3);
      // A: casa 0, tarde 1 → min 0 (casa). B: casa 1, manana 0 → min 0 (manana). C: manana 1, tarde 0 →
      // min 0 (tarde). Empate a 0 entre los tres: casa, manana, tarde.
      await migrateWith(async () => {
        await insertShiftList(ana, pet, 'casa', [a, b]);
        await insertShiftList(ana, pet, 'manana', [b, c]);
        await insertShiftList(ana, pet, 'tarde', [c, a]);
      });
      expect(await commonList(pet)).toEqual([
        [a, 0],
        [b, 1],
        [c, 2],
      ]);
    });

    it('un ejercicio solo de un turno pasa a estar en el plan común, ordenado por su posición', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = '', b = '', c = ''] = await insertExercises(ana, 3);
      // casa [A, B], manana [C]: A y C empatan en 0 (casa antes), B es 1.
      await migrateWith(async () => {
        await insertShiftList(ana, pet, 'casa', [a, b]);
        await insertShiftList(ana, pet, 'manana', [c]);
      });
      expect(await commonList(pet)).toEqual([
        [a, 0],
        [c, 1],
        [b, 2],
      ]);
    });

    it('una posición menor en un turno posterior gana a una mayor en uno anterior', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = '', b = '', c = ''] = await insertExercises(ana, 3);
      await migrateWith(async () => {
        await insertShiftList(ana, pet, 'casa', [a, b, c]);
        await insertShiftList(ana, pet, 'noche', [c, b]);
      });
      // A: 0 (casa); B: min(1, 1) → 1; C: min(2, 0) → 0 (noche). Orden: A(0,casa), C(0,noche), B(1).
      expect(await commonList(pet)).toEqual([
        [a, 0],
        [c, 1],
        [b, 2],
      ]);
    });

    it('renumera sin huecos de 0 a n-1', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = '', b = '', c = ''] = await insertExercises(ana, 3);
      await migrateWith(async () => {
        await insertShiftList(ana, pet, 'manana', [a, b, c], [4, 9, 20]);
      });
      expect(await commonList(pet)).toEqual([
        [a, 0],
        [b, 1],
        [c, 2],
      ]);
    });

    it('conserva la fila (y su id) del ejercicio en la posición mínima', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = '', b = ''] = await insertExercises(ana, 2);
      let keptId = '';
      await migrateWith(async () => {
        await insertShiftList(ana, pet, 'casa', [b, a]); // A en casa: posición 1
        const [idOfA] = await insertShiftList(ana, pet, 'manana', [a]); // A en manana: posición 0
        keptId = idOfA ?? '';
      });
      const kept = await rows<{ id: string }>(
        'SELECT id FROM pet_plan_items WHERE pet_id = $1 AND exercise_id = $2',
        [pet, a],
      );
      expect(kept.map((r) => r.id)).toEqual([keptId]);
    });

    it('cada mascota se unifica por separado', async () => {
      const ana = await insertUser();
      const luna = await insertPet(ana, 'Luna');
      const rex = await insertPet(ana, 'Rex');
      const [a = '', b = '', c = ''] = await insertExercises(ana, 3);
      await migrateWith(async () => {
        await insertShiftList(ana, luna, 'casa', [a, b]);
        await insertShiftList(ana, luna, 'tarde', [b]);
        await insertShiftList(ana, rex, 'noche', [c, a]);
      });
      expect(await commonList(luna)).toEqual([
        [a, 0],
        [b, 1],
      ]);
      expect(await commonList(rex)).toEqual([
        [c, 0],
        [a, 1],
      ]);
    });

    it('una mascota sin ejercicios en el plan no cambia nada', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      await migrateWith(async () => {});
      expect(await commonList(pet)).toEqual([]);
    });

    it('acepta exactamente 30 ejercicios distintos repartidos entre turnos', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const exercises = await insertExercises(ana, 30);
      await migrateWith(async () => {
        await insertShiftList(ana, pet, 'casa', exercises.slice(0, 15));
        await insertShiftList(ana, pet, 'manana', exercises.slice(15));
        // Y alguno repetido entre turnos: no cuenta como distinto.
        await insertShiftList(ana, pet, 'tarde', exercises.slice(0, 5));
      });
      const list = await commonList(pet);
      expect(list).toHaveLength(30);
      expect(list.map(([, position]) => position)).toEqual(Array.from({ length: 30 }, (_, i) => i));
      expect(new Set(list.map(([exerciseId]) => exerciseId)).size).toBe(30);
    });
  });

  describe('datos conflictivos: más de 30 ejercicios distintos', () => {
    it('falla con un mensaje claro y no cambia ningún dato ni el esquema', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const exercises = await insertExercises(ana, 31);
      await down();
      await insertShiftList(ana, pet, 'casa', exercises.slice(0, 20));
      await insertShiftList(ana, pet, 'manana', exercises.slice(20));
      const before = await snapshot('pet_plan_items', 'shift, position');

      await expect(up()).rejects.toThrow(/más de 30 ejercicios distintos/);

      // Nada cambió: sigue el esquema antiguo, la migración no consta y las 31 filas están intactas.
      expect(await applied()).toBe(false);
      expect(await shiftColumnExists()).toBe(true);
      expect(await snapshot('pet_plan_items', 'shift, position')).toEqual(before);
      expect(before).toHaveLength(31);
    });

    it('solo bloquea a quien tiene más de 30: con otra mascota válida tampoco se aplica nada', async () => {
      const ana = await insertUser();
      const ok = await insertPet(ana, 'Luna');
      const big = await insertPet(ana, 'Gran plan');
      const exercises = await insertExercises(ana, 31);
      await down();
      await insertShiftList(ana, ok, 'casa', exercises.slice(0, 3));
      await insertShiftList(ana, big, 'casa', exercises.slice(0, 16));
      await insertShiftList(ana, big, 'tarde', exercises.slice(15));
      await expect(up()).rejects.toThrow(/1 mascota\(s\)/);
      expect(await applied()).toBe(false);
      expect(await shiftColumnExists()).toBe(true);
      expect(await rows('SELECT 1 FROM pet_plan_items WHERE pet_id = $1', [ok])).toHaveLength(3);
    });
  });

  describe('turnos activados e historial', () => {
    it('al aplicarla se conservan los estados de activación de los cuatro turnos', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = ''] = await insertExercises(ana, 1);
      await down();
      await insertShiftStates(ana, pet, { casa: true, manana: false, tarde: true, noche: false });
      await insertShiftList(ana, pet, 'casa', [a]);
      const before = await snapshot('pet_training_shifts', 'shift');
      await up();
      expect(await snapshot('pet_training_shifts', 'shift')).toEqual(before);
      expect(
        (
          await rows<{ shift: string; enabled: boolean }>(
            'SELECT shift, enabled FROM pet_training_shifts WHERE pet_id = $1 ORDER BY shift',
            [pet],
          )
        ).map((r) => [r.shift, r.enabled]),
      ).toEqual([
        ['casa', true],
        ['manana', false],
        ['noche', false],
        ['tarde', true],
      ]);
    });

    it('un turno desactivado conserva su lista: el plan común sigue ahí', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = '', b = ''] = await insertExercises(ana, 2);
      await down();
      await insertShiftStates(ana, pet, { casa: true, manana: true, tarde: true, noche: false });
      await insertShiftList(ana, pet, 'noche', [a, b]);
      await up();
      expect(await commonList(pet)).toEqual([
        [a, 0],
        [b, 1],
      ]);
    });

    it('los registros históricos (con turno y sin turno) quedan idénticos tras aplicarla', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a] = await Promise.all([insertExercise(ana, 'A')]);
      await down();
      await insertShiftList(ana, pet, 'casa', [a?.exerciseId ?? '']);
      await insertLogs(ana, pet, a?.exerciseId ?? '', a?.levelId ?? '');
      const before = await snapshot('training_logs', 'id');
      expect(before).toHaveLength(4);
      await up();
      expect(await snapshot('training_logs', 'id')).toEqual(before);
      const shifts = await rows<{ shift: string | null }>(
        'SELECT shift FROM training_logs ORDER BY shift NULLS LAST',
      );
      expect(shifts.map((r) => r.shift)).toEqual(['casa', 'manana', 'noche', null]);
    });

    it('quitar un ejercicio del plan común no toca su historial', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const a = await insertExercise(ana, 'A');
      await insertCommonList(ana, pet, [a.exerciseId]);
      await insertLogs(ana, pet, a.exerciseId, a.levelId);
      await pool.query('DELETE FROM pet_plan_items WHERE pet_id = $1', [pet]);
      expect(await rows('SELECT 1 FROM training_logs WHERE pet_id = $1', [pet])).toHaveLength(4);
    });
  });

  describe('down (reversión aproximada)', () => {
    it('copia la lista común, con el mismo orden, a los cuatro turnos y conserva los ids de casa', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = '', b = '', c = ''] = await insertExercises(ana, 3);
      await insertCommonList(ana, pet, [a, b, c]);
      const commonIds = (
        await rows<{ id: string }>(
          'SELECT id FROM pet_plan_items WHERE pet_id = $1 ORDER BY position',
          [pet],
        )
      ).map((r) => r.id);

      await down();

      expect(await applied()).toBe(false);
      expect(await shiftColumnExists()).toBe(true);
      for (const shift of SHIFTS) {
        const list = await rows<{ exercise_id: string; position: number }>(
          'SELECT exercise_id, position FROM pet_plan_items WHERE pet_id = $1 AND shift = $2 ORDER BY position',
          [pet, shift],
        );
        expect(list.map((r) => [r.exercise_id, r.position])).toEqual([
          [a, 0],
          [b, 1],
          [c, 2],
        ]);
      }
      expect(await rows('SELECT 1 FROM pet_plan_items WHERE pet_id = $1', [pet])).toHaveLength(12);
      const casaIds = (
        await rows<{ id: string }>(
          `SELECT id FROM pet_plan_items WHERE pet_id = $1 AND shift = 'casa' ORDER BY position`,
          [pet],
        )
      ).map((r) => r.id);
      expect(casaIds).toEqual(commonIds);
    });

    it('restablece las restricciones por turno (y la columna es obligatoria)', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = ''] = await insertExercises(ana, 1);
      await down();
      const names = (await constraints()).map((c) => c.conname);
      expect(names).toEqual(
        expect.arrayContaining([
          'pet_plan_items_pet_shift_exercise_key',
          'pet_plan_items_pet_shift_position_key',
          'pet_plan_items_shift_check',
        ]),
      );
      expect(names).not.toContain('pet_plan_items_pet_exercise_key');
      await insertShiftList(ana, pet, 'casa', [a]);
      await expect(insertShiftList(ana, pet, 'casa', [a])).rejects.toThrow();
      await expect(
        pool.query(
          `INSERT INTO pet_plan_items (user_id, pet_id, exercise_id, position) VALUES ($1, $2, $3, 3)`,
          [ana, pet, a],
        ),
      ).rejects.toThrow();
    });

    it('no toca los estados de activación ni el historial', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const a = await insertExercise(ana, 'A');
      await insertShiftStates(ana, pet, { casa: false, manana: true, tarde: false, noche: true });
      await insertCommonList(ana, pet, [a.exerciseId]);
      await insertLogs(ana, pet, a.exerciseId, a.levelId);
      const shiftsBefore = await snapshot('pet_training_shifts', 'shift');
      const logsBefore = await snapshot('training_logs', 'id');

      await down();

      expect(await snapshot('pet_training_shifts', 'shift')).toEqual(shiftsBefore);
      expect(await snapshot('training_logs', 'id')).toEqual(logsBefore);
    });

    it('no se pierde ningún ejercicio del plan actual: aplicar up otra vez devuelve la misma lista', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const exercises = await insertExercises(ana, 30);
      await insertCommonList(ana, pet, exercises);
      const before = await commonList(pet);

      await down();
      expect(await rows('SELECT 1 FROM pet_plan_items WHERE pet_id = $1', [pet])).toHaveLength(120);
      await up();

      expect(await commonList(pet)).toEqual(before);
    });

    it('LIMITACIÓN: no recupera las listas por turno originales, solo la lista común en cada turno', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = '', b = '', c = ''] = await insertExercises(ana, 3);
      await down();
      await insertShiftList(ana, pet, 'casa', [a, b]);
      await insertShiftList(ana, pet, 'manana', [c]);
      await up(); // se pierde en qué turno estaba cada ejercicio y el orden de cada turno
      await down();

      const lists = new Map<Shift, string[]>();
      for (const shift of SHIFTS) {
        lists.set(
          shift,
          (
            await rows<{ exercise_id: string }>(
              'SELECT exercise_id FROM pet_plan_items WHERE pet_id = $1 AND shift = $2 ORDER BY position',
              [pet, shift],
            )
          ).map((r) => r.exercise_id),
        );
      }
      // Antes: casa [A, B], manana [C]. Ahora: los cuatro turnos con [A, C, B].
      expect(lists.get('casa')).toEqual([a, c, b]);
      for (const shift of SHIFTS) expect(lists.get(shift)).toEqual(lists.get('casa'));
      expect(lists.get('manana')).not.toEqual([c]);
    });
  });

  describe('ida y vuelta', () => {
    it('aplicar, revertir y volver a aplicar con datos deja el plan estable', async () => {
      const ana = await insertUser();
      const pet = await insertPet(ana);
      const [a = '', b = ''] = await insertExercises(ana, 2);
      await insertCommonList(ana, pet, [a, b]);
      await down();
      await up();
      await down();
      await up();
      expect(await commonList(pet)).toEqual([
        [a, 0],
        [b, 1],
      ]);
      expect(await applied()).toBe(true);
    });
  });
});
