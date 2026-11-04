import {
  TRAINING_SHIFTS,
  type Exercise,
  type ExerciseLevel,
  type ShiftTrainingLog,
  type TrainingDayScoreData,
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

export type ScoreExerciseResult =
  | { scored: true; trainingLog: ShiftTrainingLog }
  | {
      scored: false;
      reason:
        | 'pet_not_found'
        | 'exercise_not_found'
        | 'level_not_found'
        | 'level_exercise_mismatch'
        | 'shift_disabled'
        | 'exercise_not_in_plan';
    };

export type DeleteScoreResult =
  | { removed: true }
  | {
      removed: false;
      reason:
        | 'pet_not_found'
        | 'exercise_not_found'
        | 'shift_disabled'
        | 'exercise_not_in_plan'
        | 'score_not_found';
    };

export interface PlanRepository {
  // El plan de la mascota: los cuatro turnos (casa, manana, tarde y noche, en ese orden) con su estado, y
  // UNA sola lista de ejercicios comunes a los cuatro, por posición. null si la mascota no es del usuario
  // o no existe.
  getPlan(userId: string, petId: string): Promise<TrainingPlan | null>;
  // Vista diaria de una mascota en una fecha (YYYY-MM-DD ya validada; se puede consultar cualquier
  // fecha). Los cuatro turnos con su estado y sus ejercicios: primero los del plan, por posición, y
  // después los que tienen registro de ese turno en la fecha pero ya no están en el plan, por
  // created_at e id. Cada ejercicio con su registro del día (o null: sin puntuar, nunca un cero) y el
  // último nivel usado como sugerencia. Los registros sin turno van aparte (legacyLogs). Solo lectura.
  // null si la mascota no es del usuario o no existe.
  getDay(userId: string, petId: string, date: string): Promise<TrainingDay | null>;
  // Sustituye el plan completo en una transacción: estado de los cuatro turnos y lista común de ejercicios
  // (la posición es el índice en `exerciseIds`, el mismo orden para los cuatro turnos). Los ejercicios que
  // ya no figuran se quitan del plan sin tocar el historial. No escribe nada y devuelve la causa si la
  // mascota no es del usuario o algún ejercicio no existe o no es accesible para él.
  replacePlan(userId: string, petId: string, data: TrainingPlanData): Promise<ReplacePlanResult>;
  // Crea o actualiza la puntuación de un ejercicio de la mascota en una fecha y un turno (YYYY-MM-DD ya
  // validada, también su intervalo): una sola fila por mascota, ejercicio, fecha y turno, de modo que
  // repetir la operación nunca duplica. Solo escribe si la mascota es del usuario, el ejercicio y el
  // nivel son accesibles, el nivel es del ejercicio, el turno está activo y el ejercicio está en su
  // plan; si no, no escribe nada y devuelve la causa. No toca otros registros ni los sin turno.
  scoreExercise(
    userId: string,
    petId: string,
    date: string,
    shift: TrainingShift,
    exerciseId: string,
    data: TrainingDayScoreData,
  ): Promise<ScoreExerciseResult>;
  // Quita la puntuación de un ejercicio de la mascota en una fecha y un turno (YYYY-MM-DD ya validada,
  // también su intervalo), con las mismas comprobaciones y el mismo orden que `scoreExercise`: mascota del
  // usuario, ejercicio accesible, turno activo y ejercicio en el plan. Solo borra la fila de ESE turno:
  // nunca otros turnos, otras fechas ni registros sin turno. Si no hay puntuación devuelve
  // `score_not_found` sin escribir nada. No es el borrado libre del Historial (`trainingLogRepository.delete`).
  deleteScore(
    userId: string,
    petId: string,
    date: string,
    shift: TrainingShift,
    exerciseId: string,
  ): Promise<DeleteScoreResult>;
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

// null si la fila no trae ejercicio.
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

interface PlanItemRow extends ExerciseColumns {
  item_id: string;
  position: number;
}

interface PlanShiftRow {
  shift: TrainingShift;
  enabled: boolean;
}

// Estado de los cuatro turnos fijos de la mascota del usuario: todos aparecen aunque falte su fila en
// pet_training_shifts (se asume activo). Sin filas: la mascota no es del usuario (o no existe).
const SELECT_PLAN_SHIFTS = `
  SELECT s.shift, COALESCE(ts.enabled, true) AS enabled
  FROM pets p
  CROSS JOIN unnest($3::text[]) AS s (shift)
  LEFT JOIN pet_training_shifts ts ON ts.pet_id = p.id AND ts.shift = s.shift
  WHERE p.id = $2 AND p.user_id = $1
  ORDER BY array_position($3::text[], s.shift)`;

// La lista común de ejercicios del plan, por posición, con sus niveles igual que en el catálogo. Solo
// ejercicios accesibles para el usuario (predefinidos o propios).
const SELECT_PLAN_ITEMS = withDifficulties(`
  SELECT i.id AS item_id, i.position,
         ex.id AS ex_id, ex.is_global AS ex_is_global, ex.name AS ex_name,
         ex.category AS ex_category, ex.description AS ex_description,
         ex.created_at AS ex_created_at, ex.updated_at AS ex_updated_at, ex.levels AS ex_levels
  FROM pet_plan_items i
  JOIN (
    ${SELECT_EXERCISES}
    WHERE e.id IN (SELECT exercise_id FROM pet_plan_items WHERE pet_id = $2 AND user_id = $1)
      AND (e.user_id IS NULL OR e.user_id = $1)
    GROUP BY e.id
  ) ex ON ex.id = i.exercise_id
  WHERE i.pet_id = $2 AND i.user_id = $1
  ORDER BY i.position`);

const toItem = (row: PlanItemRow): TrainingPlanItem | null => {
  const exercise = exerciseOf(row);
  return exercise === null ? null : { id: row.item_id, position: row.position, exercise };
};

const toPlan = (shiftRows: PlanShiftRow[], itemRows: PlanItemRow[]): TrainingPlan => ({
  shifts: TRAINING_SHIFTS.map((shift) => ({
    shift,
    enabled: shiftRows.find((row) => row.shift === shift)?.enabled ?? true,
  })),
  items: itemRows.flatMap((row) => toItem(row) ?? []),
});

// Dos lecturas: los turnos y la lista. Para que no se desfasen, quien llama las ejecuta en una sola
// transacción (instantánea de solo lectura en `getPlan`, o la de escritura en `replacePlan`).
const readPlan = async (
  db: Queryable,
  userId: string,
  petId: string,
): Promise<TrainingPlan | null> => {
  const shifts = await db.query<PlanShiftRow>(SELECT_PLAN_SHIFTS, [
    userId,
    petId,
    [...TRAINING_SHIFTS],
  ]);
  // Sin filas: la mascota no es del usuario (o no existe). Con ella siempre hay una por turno.
  if (shifts.rows.length === 0) return null;
  const items = await db.query<PlanItemRow>(SELECT_PLAN_ITEMS, [userId, petId]);
  return toPlan(shifts.rows, items.rows);
};

interface DayRow extends ExerciseColumns {
  shift: TrainingShift;
  enabled: boolean;
  planned: boolean | null;
  log_id: string | null;
  suggested_level_id: string | null;
}

// Estructura de la vista diaria: por cada turno fijo, los ejercicios del plan común (por posición, los
// mismos y en el mismo orden en los cuatro turnos) y, después, los que tienen registro con turno en la
// fecha pero ya no están en el plan (por created_at e id).
//  - Sin duplicados por construcción: el plan es único por (mascota, ejercicio), el registro con turno
//    es único por (mascota, ejercicio, fecha, turno) y la segunda rama excluye con NOT EXISTS los
//    ejercicios que están en el plan.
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
    SELECT sh.shift, i.exercise_id, true AS planned, i.position AS planned_position,
           NULL::timestamptz AS log_created_at, NULL::uuid AS log_id
    FROM pet_plan_items i
    CROSS JOIN unnest($3::text[]) AS sh (shift)
    WHERE i.pet_id = $2 AND i.user_id = $1
    UNION ALL
    SELECT l.shift, l.exercise_id, false, NULL::smallint, l.created_at, l.id
    FROM day_logs l
    WHERE NOT EXISTS (
      SELECT 1 FROM pet_plan_items i
      WHERE i.pet_id = $2 AND i.user_id = $1 AND i.exercise_id = l.exercise_id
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
  getPlan: (userId, petId) =>
    withTransaction(pool, async (client): Promise<TrainingPlan | null> => {
      // Lectura en una sola instantánea: los turnos y la lista no pueden desfasarse aunque se guarde un
      // plan mientras tanto. Debe ser la primera sentencia de la transacción.
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      return readPlan(client, userId, petId);
    }),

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

      // Todos los ejercicios deben ser predefinidos o propios. FOR KEY SHARE impide que se elimine uno
      // entre esta comprobación y la inserción.
      const distinctIds = [...new Set(data.exerciseIds)];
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

      // Lista común y orden: una sola fila por ejercicio (no hay copias por turno) y la posición es el
      // índice en `exerciseIds`. El árbitro es (pet_id, exercise_id): la unicidad de la posición es
      // diferible y se comprueba al confirmar, cuando ya se han quitado los ejercicios sobrantes, así que
      // se pueden permutar posiciones. Los elementos que se conservan mantienen su id. El máximo de 30 lo
      // valida el esquema compartido y la base de datos lo refuerza (posición 0 a 29, única por mascota).
      await client.query(
        `INSERT INTO pet_plan_items (user_id, pet_id, exercise_id, position)
         SELECT $1::uuid, $2::uuid, v.exercise_id, v.position
         FROM unnest($3::uuid[], $4::smallint[]) AS v (exercise_id, position)
         ON CONFLICT (pet_id, exercise_id)
         DO UPDATE SET position = EXCLUDED.position`,
        [userId, petId, data.exerciseIds, data.exerciseIds.map((_, index) => index)],
      );

      // Quita del plan lo que ya no figura. Solo pet_plan_items: el historial no se toca.
      await client.query(
        `DELETE FROM pet_plan_items p
         WHERE p.pet_id = $2 AND p.user_id = $1
           AND NOT (p.exercise_id = ANY($3::uuid[]))`,
        [userId, petId, data.exerciseIds],
      );

      const plan = await readPlan(client, userId, petId);
      if (!plan) throw new Error('No se pudo leer el plan guardado');
      return { replaced: true, plan };
    }),

  scoreExercise: (userId, petId, date, shift, exerciseId, data) =>
    withTransaction(pool, async (client): Promise<ScoreExerciseResult> => {
      // 1. Bloquea la fila de la mascota con FOR SHARE hasta el final: coincide con el FOR UPDATE de
      //    replacePlan, así que un cambio de plan en curso termina antes de seguir (y uno posterior
      //    espera a que esta puntuación termine). Es una sentencia aparte a propósito: en READ COMMITTED
      //    cada sentencia toma su propia instantánea, de modo que la lectura siguiente ya ve el plan
      //    DEFINITIVO. Comprueba también la propiedad.
      const pet = await client.query(
        'SELECT 1 FROM pets p WHERE p.id = $2 AND p.user_id = $1 FOR SHARE OF p',
        [userId, petId],
      );
      if (pet.rowCount !== 1) return { scored: false, reason: 'pet_not_found' };

      // 2. Estado actual, en una sola lectura: ejercicio accesible (predefinido o propio), nivel
      //    accesible y de qué ejercicio es, turno activo (sin fila se asume activo, como en el plan) y
      //    ejercicio en el plan común (no hay plan por turno).
      const state = await client.query<{
        exercise_ok: boolean;
        level_exercise_id: string | null;
        enabled: boolean;
        in_plan: boolean;
      }>(
        `SELECT EXISTS (
                  SELECT 1 FROM exercises e
                  WHERE e.id = $3 AND (e.user_id IS NULL OR e.user_id = $1)
                ) AS exercise_ok,
                (SELECT lv.exercise_id FROM exercise_levels lv
                 JOIN exercises ex ON ex.id = lv.exercise_id
                 WHERE lv.id = $5 AND (ex.user_id IS NULL OR ex.user_id = $1)) AS level_exercise_id,
                COALESCE((SELECT ts.enabled FROM pet_training_shifts ts
                          WHERE ts.pet_id = $2 AND ts.shift = $4), true) AS enabled,
                EXISTS (
                  SELECT 1 FROM pet_plan_items i
                  WHERE i.pet_id = $2 AND i.user_id = $1 AND i.exercise_id = $3
                ) AS in_plan`,
        [userId, petId, exerciseId, shift, data.levelId],
      );
      const current = state.rows[0];
      if (!current) throw new Error('No se pudo leer el estado del plan');
      if (!current.exercise_ok) return { scored: false, reason: 'exercise_not_found' };
      if (current.level_exercise_id === null) return { scored: false, reason: 'level_not_found' };
      if (current.level_exercise_id !== exerciseId) {
        return { scored: false, reason: 'level_exercise_mismatch' };
      }
      if (!current.enabled) return { scored: false, reason: 'shift_disabled' };
      if (!current.in_plan) return { scored: false, reason: 'exercise_not_in_plan' };

      // 3. Upsert atómico con el índice único parcial como árbitro (training_logs_shift_slot_key). Si ya
      //    hay registro de esa mascota, ejercicio, fecha y turno se actualiza la MISMA fila (también si
      //    otra petición lo creó entre medias); solo cambian nivel, puntuación y observaciones. La FK
      //    compuesta (level_id, exercise_id) repite que el nivel es del ejercicio.
      const written = await client.query<{ id: string }>(
        `INSERT INTO training_logs
           (user_id, pet_id, exercise_id, level_id, shift, trained_on, score, notes)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7::smallint, $8::text)
         ON CONFLICT (pet_id, exercise_id, trained_on, shift) WHERE shift IS NOT NULL
         DO UPDATE SET level_id = EXCLUDED.level_id, score = EXCLUDED.score,
                       notes = EXCLUDED.notes, updated_at = now()
         RETURNING id`,
        [userId, petId, exerciseId, data.levelId, shift, date, data.score, data.notes],
      );
      const id = written.rows[0]?.id;
      if (!id) throw new Error('No se pudo guardar la puntuación');

      const stored = await client.query<TrainingLogRow>(
        `${SELECT_LOGS} WHERE t.user_id = $1 AND t.id = $2`,
        [userId, id],
      );
      const row = stored.rows[0];
      if (!row) throw new Error('No se pudo leer la puntuación guardada');
      return { scored: true, trainingLog: { ...toTrainingLog(row), shift } };
    }),

  deleteScore: (userId, petId, date, shift, exerciseId) =>
    withTransaction(pool, async (client): Promise<DeleteScoreResult> => {
      // 1. Mismo bloqueo que scoreExercise: FOR SHARE de la mascota, que coincide con el FOR UPDATE de
      //    replacePlan. Un cambio de plan en curso termina antes de seguir y la lectura siguiente ya ve el
      //    plan DEFINITIVO (sentencia aparte, con su propia instantánea en READ COMMITTED).
      const pet = await client.query(
        'SELECT 1 FROM pets p WHERE p.id = $2 AND p.user_id = $1 FOR SHARE OF p',
        [userId, petId],
      );
      if (pet.rowCount !== 1) return { removed: false, reason: 'pet_not_found' };

      // 2. Estado actual con las mismas condiciones que scoreExercise (sin nivel, que aquí no existe).
      const state = await client.query<{
        exercise_ok: boolean;
        enabled: boolean;
        in_plan: boolean;
      }>(
        `SELECT EXISTS (
                  SELECT 1 FROM exercises e
                  WHERE e.id = $3 AND (e.user_id IS NULL OR e.user_id = $1)
                ) AS exercise_ok,
                COALESCE((SELECT ts.enabled FROM pet_training_shifts ts
                          WHERE ts.pet_id = $2 AND ts.shift = $4), true) AS enabled,
                EXISTS (
                  SELECT 1 FROM pet_plan_items i
                  WHERE i.pet_id = $2 AND i.user_id = $1 AND i.exercise_id = $3
                ) AS in_plan`,
        [userId, petId, exerciseId, shift],
      );
      const current = state.rows[0];
      if (!current) throw new Error('No se pudo leer el estado del plan');
      if (!current.exercise_ok) return { removed: false, reason: 'exercise_not_found' };
      if (!current.enabled) return { removed: false, reason: 'shift_disabled' };
      if (!current.in_plan) return { removed: false, reason: 'exercise_not_in_plan' };

      // 3. Borra solo la puntuación de esa mascota, ejercicio, fecha y turno. La igualdad con el turno
      //    excluye los registros sin turno (shift IS NULL) y los de otros turnos.
      const removed = await client.query<{ id: string }>(
        `DELETE FROM training_logs
         WHERE user_id = $1 AND pet_id = $2 AND exercise_id = $3
           AND trained_on = $4::date AND shift = $5
         RETURNING id`,
        [userId, petId, exerciseId, date, shift],
      );
      if (removed.rowCount === 0) return { removed: false, reason: 'score_not_found' };
      return { removed: true };
    }),
});
