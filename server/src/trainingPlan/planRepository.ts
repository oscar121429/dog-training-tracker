import {
  TRAINING_SHIFTS,
  type Exercise,
  type ExerciseLevel,
  type TrainingDay,
  type TrainingDayEntry,
  type TrainingLog,
  type TrainingPlan,
  type TrainingPlanData,
  type TrainingPlanItem,
  type TrainingShift,
} from '@dog-training/shared';
import type pg from 'pg';
import { withTransaction, type Queryable } from '../db/transaction.js';
import { SELECT_EXERCISES, toExercise, withDifficulties } from '../exercises/exerciseRepository.js';
import {
  SELECT_LOGS,
  toTrainingLog,
  type TrainingLogRow,
} from '../trainingLogs/trainingLogRepository.js';

// Acceso a datos del plan de entrenamiento de cada mascota (turnos y su lista ordenada de ejercicios).
// REGLAS DE AISLAMIENTO:
//  - Toda operación recibe el id del propietario (que sale de la sesión, nunca del cliente) y lo incluye
//    en el WHERE: una mascota de otra persona es indistinguible de una inexistente.
//  - La base de datos repite la propiedad con la FK compuesta (pet_id, user_id) de las dos tablas del
//    plan. Que un ejercicio sea accesible (predefinido o propio) NO lo puede comprobar la base de datos:
//    lo hace `replacePlan` antes de escribir.
//  - El plan es solo configuración: ninguna operación que escribe de este repositorio toca
//    `training_logs`; `getDay` solo la lee.

export type ReplacePlanResult =
  | { replaced: true; plan: TrainingPlan }
  | { replaced: false; reason: 'pet_not_found' | 'exercise_not_found' };

export interface PlanRepository {
  // Los cuatro turnos (casa, manana, tarde y noche, en ese orden) aunque no tengan ejercicios, cada uno
  // con su estado y sus ejercicios por posición. null si la mascota no es del usuario o no existe.
  getPlan(userId: string, petId: string): Promise<TrainingPlan | null>;
  // Vista diaria de una mascota en una fecha (YYYY-MM-DD ya validada; se puede consultar cualquier
  // fecha). Los cuatro turnos con su estado y sus ejercicios: primero los del plan, por posición, y
  // después los que tienen registro de ese turno en la fecha pero ya no están en el plan, por
  // created_at e id. Cada ejercicio con su registro del día (o null: sin puntuar, nunca un cero) y el
  // último nivel usado como sugerencia. Los registros sin turno van aparte (legacyLogs). Solo lectura.
  // null si la mascota no es del usuario o no existe.
  getDay(userId: string, petId: string, date: string): Promise<TrainingDay | null>;
  // Sustituye el plan completo en una transacción: estado de los cuatro turnos, ejercicios y orden
  // (la posición es el índice en `exerciseIds`). Los ejercicios que ya no figuran se quitan del plan sin
  // tocar el historial. No escribe nada y devuelve la causa si la mascota no es del usuario o algún
  // ejercicio no existe o no es accesible para él.
  replacePlan(userId: string, petId: string, data: TrainingPlanData): Promise<ReplacePlanResult>;
}

// Columnas del ejercicio (con sus niveles) que devuelven las consultas del plan y de la vista diaria.
interface ExerciseColumns {
  ex_id: string | null;
  ex_is_global: boolean | null;
  ex_name: string | null;
  ex_category: Exercise['category'] | null;
  ex_description: string | null;
  ex_created_at: Date | null;
  ex_updated_at: Date | null;
  ex_levels: ExerciseLevel[] | null;
}

interface PlanRow extends ExerciseColumns {
  shift: TrainingShift;
  enabled: boolean;
  item_id: string | null;
  position: number | null;
}

// null si la fila no trae ejercicio (turno sin ejercicios).
const exerciseOf = (row: ExerciseColumns): Exercise | null => {
  if (
    row.ex_id === null ||
    row.ex_is_global === null ||
    row.ex_name === null ||
    row.ex_category === null ||
    row.ex_created_at === null ||
    row.ex_updated_at === null ||
    row.ex_levels === null
  ) {
    return null;
  }
  return toExercise({
    id: row.ex_id,
    is_global: row.ex_is_global,
    name: row.ex_name,
    category: row.ex_category,
    description: row.ex_description,
    created_at: row.ex_created_at,
    updated_at: row.ex_updated_at,
    levels: row.ex_levels,
  });
};

// Una sola sentencia (una sola instantánea): parte de la mascota del usuario y de los cuatro turnos
// fijos, de modo que todos aparecen aunque falte su fila en pet_training_shifts (se asume activo) o no
// tengan ejercicios. Los ejercicios se agregan con sus niveles igual que en el catálogo.
const SELECT_PLAN = withDifficulties(`
  SELECT s.shift, COALESCE(ts.enabled, true) AS enabled, i.id AS item_id, i.position,
         ex.id AS ex_id, ex.is_global AS ex_is_global, ex.name AS ex_name,
         ex.category AS ex_category, ex.description AS ex_description,
         ex.created_at AS ex_created_at, ex.updated_at AS ex_updated_at, ex.levels AS ex_levels
  FROM pets p
  CROSS JOIN unnest($3::text[]) AS s (shift)
  LEFT JOIN pet_training_shifts ts ON ts.pet_id = p.id AND ts.shift = s.shift
  LEFT JOIN pet_plan_items i ON i.pet_id = p.id AND i.shift = s.shift
  LEFT JOIN (
    ${SELECT_EXERCISES}
    WHERE e.id IN (SELECT exercise_id FROM pet_plan_items WHERE pet_id = $2 AND user_id = $1)
      AND (e.user_id IS NULL OR e.user_id = $1)
    GROUP BY e.id
  ) ex ON ex.id = i.exercise_id
  WHERE p.id = $2 AND p.user_id = $1
  ORDER BY array_position($3::text[], s.shift), i.position`);

const toItem = (row: PlanRow): TrainingPlanItem | null => {
  const exercise = exerciseOf(row);
  if (row.item_id === null || row.position === null || exercise === null) return null;
  return { id: row.item_id, position: row.position, exercise };
};

const toPlan = (rows: PlanRow[]): TrainingPlan => ({
  shifts: TRAINING_SHIFTS.map((shift) => {
    const shiftRows = rows.filter((row) => row.shift === shift);
    return {
      shift,
      enabled: shiftRows[0]?.enabled ?? true,
      items: shiftRows.flatMap((row) => toItem(row) ?? []),
    };
  }),
});

const readPlan = async (
  db: Queryable,
  userId: string,
  petId: string,
): Promise<TrainingPlan | null> => {
  const result = await db.query<PlanRow>(SELECT_PLAN, [userId, petId, [...TRAINING_SHIFTS]]);
  // Sin filas: la mascota no es del usuario (o no existe). Con ella siempre hay al menos una fila por
  // turno.
  return result.rows.length === 0 ? null : toPlan(result.rows);
};

interface DayRow extends ExerciseColumns {
  shift: TrainingShift;
  enabled: boolean;
  planned: boolean | null;
  log_id: string | null;
  suggested_level_id: string | null;
}

// Estructura de la vista diaria: por cada turno fijo, los ejercicios del plan (por posición) y, después,
// los que tienen registro con turno en la fecha pero ya no están en el plan (por created_at e id).
//  - Sin duplicados por construcción: el plan es único por (mascota, turno, ejercicio), el registro con
//    turno es único por (mascota, ejercicio, fecha, turno) y la segunda rama excluye con NOT EXISTS los
//    ejercicios que ya están en el plan de ese turno.
//  - Solo se toca training_logs para LEER: no se crea ningún registro ni cero implícito.
//  - El nivel sugerido es el del último registro de la mascota con ese ejercicio, de cualquier fecha y
//    turno (índice training_logs_pet_exercise_recent_idx).
//  - Los registros sin turno no entran aquí: se leen aparte (legacyLogs).
const SELECT_DAY_ENTRIES = withDifficulties(`
  WITH day_logs AS (
    SELECT t.id, t.shift, t.exercise_id, t.created_at
    FROM training_logs t
    WHERE t.pet_id = $2 AND t.user_id = $1 AND t.trained_on = $4::date AND t.shift IS NOT NULL
  ), entries AS (
    SELECT i.shift, i.exercise_id, true AS planned, i.position AS planned_position,
           NULL::timestamptz AS log_created_at, NULL::uuid AS log_id
    FROM pet_plan_items i
    WHERE i.pet_id = $2 AND i.user_id = $1
    UNION ALL
    SELECT l.shift, l.exercise_id, false, NULL::smallint, l.created_at, l.id
    FROM day_logs l
    WHERE NOT EXISTS (
      SELECT 1 FROM pet_plan_items i
      WHERE i.pet_id = $2 AND i.user_id = $1 AND i.shift = l.shift AND i.exercise_id = l.exercise_id
    )
  )
  SELECT s.shift, COALESCE(ts.enabled, true) AS enabled, en.planned, dl.id AS log_id,
         (SELECT r.level_id FROM training_logs r
          WHERE r.pet_id = $2 AND r.user_id = $1 AND r.exercise_id = en.exercise_id
          ORDER BY r.trained_on DESC, r.created_at DESC, r.id DESC
          LIMIT 1) AS suggested_level_id,
         ex.id AS ex_id, ex.is_global AS ex_is_global, ex.name AS ex_name,
         ex.category AS ex_category, ex.description AS ex_description,
         ex.created_at AS ex_created_at, ex.updated_at AS ex_updated_at, ex.levels AS ex_levels
  FROM pets p
  CROSS JOIN unnest($3::text[]) AS s (shift)
  LEFT JOIN pet_training_shifts ts ON ts.pet_id = p.id AND ts.shift = s.shift
  LEFT JOIN entries en ON en.shift = s.shift
  LEFT JOIN day_logs dl ON dl.shift = en.shift AND dl.exercise_id = en.exercise_id
  LEFT JOIN (
    ${SELECT_EXERCISES}
    WHERE e.id IN (SELECT exercise_id FROM entries) AND (e.user_id IS NULL OR e.user_id = $1)
    GROUP BY e.id
  ) ex ON ex.id = en.exercise_id
  WHERE p.id = $2 AND p.user_id = $1
  ORDER BY array_position($3::text[], s.shift), en.planned DESC, en.planned_position,
           en.log_created_at, en.log_id`);

// Todos los registros de la mascota en la fecha (con y sin turno), con los mismos campos que el historial.
const SELECT_DAY_LOGS = `${SELECT_LOGS}
  WHERE t.user_id = $1 AND t.pet_id = $2 AND t.trained_on = $3::date
  ORDER BY t.created_at, t.id`;

const toDay = (date: string, rows: DayRow[], logs: TrainingLog[]): TrainingDay => {
  const logsById = new Map(logs.map((log) => [log.id, log]));
  return {
    date,
    shifts: TRAINING_SHIFTS.map((shift) => {
      const shiftRows = rows.filter((row) => row.shift === shift);
      return {
        shift,
        enabled: shiftRows[0]?.enabled ?? true,
        entries: shiftRows.flatMap((row): TrainingDayEntry[] => {
          const exercise = exerciseOf(row);
          if (exercise === null || row.planned === null) return [];
          const stored = row.log_id === null ? undefined : logsById.get(row.log_id);
          // El registro de un turno siempre trae turno; si no, la fila es incoherente y se descarta.
          const log = stored?.shift == null ? null : { ...stored, shift: stored.shift };
          return [
            { exercise, planned: row.planned, suggestedLevelId: row.suggested_level_id, log },
          ];
        }),
      };
    }),
    legacyLogs: logs.flatMap((log) => (log.shift === null ? [{ ...log, shift: null }] : [])),
  };
};

export const createPlanRepository = (pool: pg.Pool): PlanRepository => ({
  getPlan: (userId, petId) => readPlan(pool, userId, petId),

  getDay: (userId, petId, date) =>
    withTransaction(pool, async (client): Promise<TrainingDay | null> => {
      // Lectura en una sola instantánea: la estructura del día y sus registros no pueden desfasarse
      // aunque se escriba mientras tanto. Debe ser la primera sentencia de la transacción.
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const entries = await client.query<DayRow>(SELECT_DAY_ENTRIES, [
        userId,
        petId,
        [...TRAINING_SHIFTS],
        date,
      ]);
      // Sin filas: la mascota no es del usuario (o no existe). Con ella hay al menos una por turno.
      if (entries.rows.length === 0) return null;
      const logs = await client.query<TrainingLogRow>(SELECT_DAY_LOGS, [userId, petId, date]);
      return toDay(date, entries.rows, logs.rows.map(toTrainingLog));
    }),

  replacePlan: (userId, petId, data) =>
    withTransaction(pool, async (client): Promise<ReplacePlanResult> => {
      // Bloquea la fila de la mascota hasta el final: dos reemplazos simultáneos de la misma mascota se
      // ejecutan uno detrás de otro y comprueba la propiedad en la misma sentencia.
      const pet = await client.query(
        'SELECT 1 FROM pets WHERE id = $2 AND user_id = $1 FOR UPDATE',
        [userId, petId],
      );
      if (pet.rowCount !== 1) return { replaced: false, reason: 'pet_not_found' };

      const itemShifts: string[] = [];
      const itemExerciseIds: string[] = [];
      const itemPositions: number[] = [];
      for (const { shift, exerciseIds } of data.shifts) {
        exerciseIds.forEach((exerciseId, index) => {
          itemShifts.push(shift);
          itemExerciseIds.push(exerciseId);
          itemPositions.push(index);
        });
      }

      // Todos los ejercicios deben ser predefinidos o propios. FOR KEY SHARE impide que se elimine uno
      // entre esta comprobación y la inserción.
      const distinctIds = [...new Set(itemExerciseIds)];
      if (distinctIds.length > 0) {
        const accessible = await client.query(
          `SELECT id FROM exercises
           WHERE id = ANY($2::uuid[]) AND (user_id IS NULL OR user_id = $1)
           FOR KEY SHARE`,
          [userId, distinctIds],
        );
        if (accessible.rowCount !== distinctIds.length) {
          return { replaced: false, reason: 'exercise_not_found' };
        }
      }

      // Estado de los cuatro turnos; solo cambia updated_at si el estado cambia de verdad.
      await client.query(
        `INSERT INTO pet_training_shifts (pet_id, user_id, shift, enabled)
         SELECT $2::uuid, $1::uuid, v.shift, v.enabled
         FROM unnest($3::text[], $4::boolean[]) AS v (shift, enabled)
         ON CONFLICT (pet_id, shift)
         DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()
         WHERE pet_training_shifts.enabled IS DISTINCT FROM EXCLUDED.enabled`,
        [userId, petId, data.shifts.map((s) => s.shift), data.shifts.map((s) => s.enabled)],
      );

      // Ejercicios y orden. El árbitro es (pet_id, shift, exercise_id): la unicidad de la posición es
      // diferible y se comprueba al confirmar, cuando ya se han quitado los ejercicios sobrantes, así
      // que se pueden permutar posiciones. Los elementos que se conservan mantienen su id.
      await client.query(
        `INSERT INTO pet_plan_items (user_id, pet_id, shift, exercise_id, position)
         SELECT $1::uuid, $2::uuid, v.shift, v.exercise_id, v.position
         FROM unnest($3::text[], $4::uuid[], $5::smallint[]) AS v (shift, exercise_id, position)
         ON CONFLICT (pet_id, shift, exercise_id)
         DO UPDATE SET position = EXCLUDED.position`,
        [userId, petId, itemShifts, itemExerciseIds, itemPositions],
      );

      // Quita del plan lo que ya no figura. Solo pet_plan_items: el historial no se toca.
      await client.query(
        `DELETE FROM pet_plan_items p
         WHERE p.pet_id = $2 AND p.user_id = $1
           AND NOT EXISTS (
             SELECT 1 FROM unnest($3::text[], $4::uuid[]) AS v (shift, exercise_id)
             WHERE v.shift = p.shift AND v.exercise_id = p.exercise_id
           )`,
        [userId, petId, itemShifts, itemExerciseIds],
      );

      const plan = await readPlan(client, userId, petId);
      if (!plan) throw new Error('No se pudo leer el plan guardado');
      return { replaced: true, plan };
    }),
});
