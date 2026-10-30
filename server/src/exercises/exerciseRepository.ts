import {
  EXERCISE_CATEGORIES,
  EXERCISE_DIFFICULTIES,
  MAX_CUSTOM_EXERCISES_PER_USER,
  type Exercise,
  type ExerciseData,
  type ExerciseLevel,
} from '@dog-training/shared';
import type pg from 'pg';
import { withTransaction, type Queryable } from '../db/transaction.js';

// Acceso a datos del catálogo de ejercicios. REGLAS DE AISLAMIENTO:
//  - Lectura: los ejercicios predefinidos (user_id IS NULL) y los propios. Los personalizados de otra
//    persona son indistinguibles de un ejercicio inexistente (null).
//  - Escritura (crear, editar, eliminar): SIEMPRE con `user_id = <usuario de la sesión>` en el WHERE.
//    Como user_id es NULL en los predefinidos, nunca coincide: los ejercicios globales no se pueden
//    modificar ni eliminar desde aquí.

export type CreateExerciseResult =
  { created: true; exercise: Exercise } | { created: false; reason: 'limit' };

// Se intenta eliminar un ejercicio, o quitar un nivel al editarlo, y hay sesiones de entrenamiento
// que lo usan. Nunca se borran ni se archivan sesiones para resolverlo: la operación se rechaza.
export class ExerciseInUseError extends Error {
  constructor(readonly reason: 'delete' | 'remove_level') {
    super('El ejercicio o alguno de sus niveles tiene sesiones de entrenamiento registradas');
    this.name = 'ExerciseInUseError';
  }
}

const FOREIGN_KEY_VIOLATION = '23503';

// Última barrera: training_logs.level_id referencia exercise_levels sin cascada, así que PostgreSQL
// rechaza cualquier borrado de un nivel con sesiones aunque la comprobación previa no lo viera
// (p. ej. una sesión creada justo en ese instante).
const isForeignKeyViolation = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: unknown }).code === FOREIGN_KEY_VIOLATION;

export interface ExerciseRepository {
  // Predefinidos (por categoría y posición) y después los propios (por nombre).
  list(userId: string): Promise<Exercise[]>;
  get(userId: string, exerciseId: string): Promise<Exercise | null>;
  create(userId: string, data: ExerciseData): Promise<CreateExerciseResult>;
  // Reemplaza los datos y los niveles de un ejercicio PROPIO. Los niveles se identifican por su
  // dificultad: los existentes conservan su id (las sesiones se asocian a él). Lanza
  // ExerciseInUseError, sin cambiar nada, si el cuerpo omite un nivel que tiene sesiones.
  update(userId: string, exerciseId: string, data: ExerciseData): Promise<Exercise | null>;
  // true si había un ejercicio PROPIO con ese id y se eliminó (sus niveles, en cascada). Lanza
  // ExerciseInUseError si algún nivel tiene sesiones.
  delete(userId: string, exerciseId: string): Promise<boolean>;
}

export interface ExerciseRow {
  id: string;
  is_global: boolean;
  name: string;
  category: Exercise['category'];
  description: string | null;
  created_at: Date;
  updated_at: Date;
  levels: ExerciseLevel[];
}

// Ejercicio con sus niveles en un único resultado (json_agg ordena de fácil a avanzado).
export const SELECT_EXERCISES = `
  SELECT e.id, (e.user_id IS NULL) AS is_global, e.name, e.category, e.description,
         e.created_at, e.updated_at,
         COALESCE(
           json_agg(
             json_build_object(
               'id', l.id,
               'difficulty', l.difficulty,
               'instructions', l.instructions,
               'successCriteria', l.success_criteria
             )
             ORDER BY array_position($DIFFICULTIES, l.difficulty)
           ) FILTER (WHERE l.id IS NOT NULL),
           '[]'::json
         ) AS levels
  FROM exercises e
  LEFT JOIN exercise_levels l ON l.exercise_id = e.id`;

const sqlList = (values: readonly string[]): string =>
  `ARRAY[${values.map((value) => `'${value}'`).join(', ')}]::text[]`;

// Las listas salen de constantes del código (nunca de entrada externa).
export const withDifficulties = (sql: string): string =>
  sql.replace('$DIFFICULTIES', sqlList(EXERCISE_DIFFICULTIES));

export const toExercise = (row: ExerciseRow): Exercise => ({
  id: row.id,
  scope: row.is_global ? 'global' : 'custom',
  name: row.name,
  category: row.category,
  description: row.description,
  levels: row.levels,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const fetchVisible = async (
  db: Queryable,
  userId: string,
  exerciseId: string,
): Promise<Exercise | null> => {
  const result = await db.query<ExerciseRow>(
    `${withDifficulties(SELECT_EXERCISES)}
     WHERE e.id = $2 AND (e.user_id IS NULL OR e.user_id = $1)
     GROUP BY e.id`,
    [userId, exerciseId],
  );
  const row = result.rows[0];
  return row ? toExercise(row) : null;
};

const insertLevel = (db: Queryable, exerciseId: string, level: ExerciseData['levels'][number]) =>
  db.query(
    `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (exercise_id, difficulty)
     DO UPDATE SET instructions = EXCLUDED.instructions,
                   success_criteria = EXCLUDED.success_criteria`,
    [exerciseId, level.difficulty, level.instructions, level.successCriteria],
  );

export const createExerciseRepository = (pool: pg.Pool): ExerciseRepository => ({
  async list(userId) {
    const result = await pool.query<ExerciseRow>(
      `${withDifficulties(SELECT_EXERCISES)}
       WHERE e.user_id IS NULL OR e.user_id = $1
       GROUP BY e.id
       ORDER BY (e.user_id IS NOT NULL),
                array_position(${sqlList(EXERCISE_CATEGORIES)}, e.category),
                e.position, lower(e.name), e.id`,
      [userId],
    );
    return result.rows.map(toExercise);
  },

  get: (userId, exerciseId) => fetchVisible(pool, userId, exerciseId),

  create: (userId, data) =>
    withTransaction(pool, async (client): Promise<CreateExerciseResult> => {
      // Bloquea la fila del usuario: dos altas simultáneas se ejecutan una detrás de otra y el límite
      // no se puede rebasar.
      const owner = await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
      if (owner.rowCount !== 1) throw new Error('El usuario de la sesión ya no existe');

      const count = await client.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM exercises WHERE user_id = $1',
        [userId],
      );
      if ((count.rows[0]?.n ?? 0) >= MAX_CUSTOM_EXERCISES_PER_USER) {
        return { created: false, reason: 'limit' };
      }

      const created = await client.query<{ id: string }>(
        `INSERT INTO exercises (user_id, category, name, description)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [userId, data.category, data.name, data.description],
      );
      const id = created.rows[0]?.id;
      if (!id) throw new Error('No se pudo crear el ejercicio');
      for (const level of data.levels) await insertLevel(client, id, level);

      const exercise = await fetchVisible(client, userId, id);
      if (!exercise) throw new Error('No se pudo leer el ejercicio creado');
      return { created: true, exercise };
    }),

  update: (userId, exerciseId, data) =>
    withTransaction(pool, async (client) => {
      // Solo un ejercicio PROPIO: los predefinidos (user_id NULL) y los ajenos no coinciden. La fila
      // queda bloqueada hasta el final de la transacción.
      const owned = await client.query(
        'SELECT 1 FROM exercises WHERE id = $2 AND user_id = $1 FOR UPDATE',
        [userId, exerciseId],
      );
      if (owned.rowCount !== 1) return null;

      // Antes de escribir nada: los niveles que el cuerpo omite se eliminarían, y no pueden tener
      // sesiones. Se rechaza toda la edición (la transacción se deshace al lanzar el error).
      const difficulties = data.levels.map((level) => level.difficulty);
      const inUse = await client.query(
        `SELECT 1 FROM exercise_levels l
         WHERE l.exercise_id = $1 AND l.difficulty <> ALL($2::text[])
           AND EXISTS (SELECT 1 FROM training_logs t WHERE t.level_id = l.id)
         LIMIT 1`,
        [exerciseId, difficulties],
      );
      if ((inUse.rowCount ?? 0) > 0) throw new ExerciseInUseError('remove_level');

      await client.query(
        `UPDATE exercises
         SET category = $3, name = $4, description = $5, updated_at = now()
         WHERE id = $2 AND user_id = $1`,
        [userId, exerciseId, data.category, data.name, data.description],
      );
      // Los niveles que siguen presentes se actualizan en su sitio (conservan su id).
      for (const level of data.levels) await insertLevel(client, exerciseId, level);
      try {
        await client.query(
          `DELETE FROM exercise_levels WHERE exercise_id = $1 AND difficulty <> ALL($2::text[])`,
          [exerciseId, difficulties],
        );
      } catch (error) {
        if (isForeignKeyViolation(error)) throw new ExerciseInUseError('remove_level');
        throw error;
      }
      return fetchVisible(client, userId, exerciseId);
    }),

  async delete(userId, exerciseId) {
    // Una sola sentencia atómica: si algún nivel tiene sesiones, PostgreSQL rechaza el borrado en
    // cascada (FK sin cascada desde training_logs) y no se elimina nada.
    try {
      const result = await pool.query('DELETE FROM exercises WHERE id = $2 AND user_id = $1', [
        userId,
        exerciseId,
      ]);
      return (result.rowCount ?? 0) > 0;
    } catch (error) {
      if (isForeignKeyViolation(error)) throw new ExerciseInUseError('delete');
      throw error;
    }
  },
});
