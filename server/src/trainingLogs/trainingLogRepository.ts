import type {
  ExerciseDifficulty,
  TrainingStats,
  TrainingLog,
  TrainingLogData,
  TrainingShift,
} from '@dog-training/shared';
import type { Queryable } from '../db/transaction.js';
import type { TrainingLogCursor } from './trainingLogCursor.js';

// Acceso a datos de las sesiones de entrenamiento. REGLAS DE AISLAMIENTO:
//  - Toda operación recibe el id del propietario (que sale de la sesión, nunca del cliente) y lo incluye
//    en el WHERE: una sesión de otra persona es indistinguible de una inexistente (null / false).
//  - Escritura (crear, editar): la mascota debe ser del usuario y el nivel debe pertenecer a un
//    ejercicio predefinido o propio, comprobado en la MISMA sentencia que escribe. Si no se cumple,
//    no se escribe nada y se devuelve null (el mismo resultado que un recurso inexistente).
//  - La base de datos repite la regla de la mascota con una FK compuesta (pet_id, user_id) y la del
//    nivel con otra (level_id, exercise_id): el nivel pertenece siempre al ejercicio guardado.
//  - El ejercicio no se recibe: training_logs.exercise_id se deriva SIEMPRE del nivel
//    (exercise_levels.exercise_id) dentro de la propia sentencia; nunca viene del cliente.
//  - Turnos: las sesiones creadas aquí (flujo «Registrar sesión») no tienen turno (shift NULL). En una
//    sesión CON turno solo se pueden cambiar el nivel (del mismo ejercicio), la puntuación y las
//    observaciones: mascota, fecha, turno y ejercicio son inmutables (lo exige la sentencia UPDATE).

export interface TrainingLogListQuery {
  petId?: string;
  exerciseId?: string;
  // Solo sesiones de ese turno. Sin este filtro se listan todas, también las que no tienen turno.
  shift?: TrainingShift;
  from?: string;
  to?: string;
  limit: number;
  cursor?: TrainingLogCursor;
}

export interface TrainingLogPage {
  logs: TrainingLog[];
  // Posición de la última fila de la página si hay más resultados; null si no.
  nextCursor: TrainingLogCursor | null;
}

export interface TrainingLogRepository {
  // null si se filtra por una mascota o un ejercicio que el usuario no puede ver (o que no existe).
  list(userId: string, query: TrainingLogListQuery): Promise<TrainingLogPage | null>;
  get(userId: string, logId: string): Promise<TrainingLog | null>;
  // null si la mascota no es del usuario o el nivel no es accesible (o no existen).
  create(userId: string, data: TrainingLogData): Promise<TrainingLog | null>;
  // null si la sesión no es del usuario, la mascota o el nivel nuevos no son accesibles, la fecha
  // CAMBIA y queda fuera de `allowedDates`, o la sesión tiene turno y se intenta cambiar su mascota, su
  // fecha o su ejercicio. La fecha guardada puede conservarse aunque tenga más de 30 días: todas estas
  // comprobaciones se hacen en la propia sentencia, contra los valores guardados, sin confiar en
  // ninguna lectura previa.
  update(
    userId: string,
    logId: string,
    data: TrainingLogData,
    allowedDates: { min: string; max: string },
  ): Promise<TrainingLog | null>;
  // Ejercicio al que pertenece un nivel, si el nivel es accesible para el usuario (de un ejercicio
  // predefinido o propio); null si no existe o no es accesible.
  findLevelExerciseId(userId: string, levelId: string): Promise<string | null>;
  // true si había una sesión de ese usuario y se eliminó.
  delete(userId: string, logId: string): Promise<boolean>;
  // Estadísticas agregadas de una mascota del usuario. null si la mascota no es suya (o no existe) o el
  // ejercicio filtrado no es accesible. Sin registros en el intervalo: listas vacías (nunca ceros).
  getStats(userId: string, query: TrainingStatsQuery): Promise<TrainingStatsData | null>;
}

export interface TrainingStatsQuery {
  petId: string;
  // Intervalo ya resuelto y validado, ambos extremos incluidos.
  from: string;
  to: string;
  exerciseId?: string;
  shift?: TrainingShift;
}

export type TrainingStatsData = Pick<TrainingStats, 'series' | 'weeks'>;

interface StatsPointRow {
  date: string;
  average_score: number;
  score_count: number;
}

interface StatsWeekRow {
  week_start: string;
  active_days: number;
  score_count: number;
  average_score: number;
}

export interface TrainingLogRow {
  id: string;
  pet_id: string;
  pet_name: string;
  exercise_id: string;
  exercise_name: string;
  level_id: string;
  difficulty: ExerciseDifficulty;
  shift: TrainingShift | null;
  trained_on: string;
  score: number;
  notes: string | null;
  created_at: Date;
  updated_at: Date;
  // created_at con microsegundos, para el cursor (un Date de JavaScript los perdería).
  cursor_created_at: string;
}

// La fecha sale como texto YYYY-MM-DD (el controlador de pg convertiría un `date` en un Date con zona
// horaria local). El ejercicio sale de la columna guardada (t.exercise_id), que la FK compuesta
// mantiene coherente con el nivel; el nivel solo aporta su dificultad.
export const SELECT_LOGS = `
  SELECT t.id, t.pet_id, p.name AS pet_name, t.exercise_id, e.name AS exercise_name,
         t.level_id, l.difficulty, t.shift, to_char(t.trained_on, 'YYYY-MM-DD') AS trained_on,
         t.score, t.notes, t.created_at, t.updated_at,
         to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
           AS cursor_created_at
  FROM training_logs t
  JOIN pets p ON p.id = t.pet_id AND p.user_id = t.user_id
  JOIN exercise_levels l ON l.id = t.level_id
  JOIN exercises e ON e.id = t.exercise_id`;

export const toTrainingLog = (row: TrainingLogRow): TrainingLog => ({
  id: row.id,
  petId: row.pet_id,
  petName: row.pet_name,
  exerciseId: row.exercise_id,
  exerciseName: row.exercise_name,
  levelId: row.level_id,
  difficulty: row.difficulty,
  shift: row.shift,
  trainedOn: row.trained_on,
  score: row.score,
  notes: row.notes,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const fetchOwned = async (
  db: Queryable,
  userId: string,
  logId: string,
): Promise<TrainingLog | null> => {
  const result = await db.query<TrainingLogRow>(
    `${SELECT_LOGS} WHERE t.user_id = $1 AND t.id = $2`,
    [userId, logId],
  );
  const row = result.rows[0];
  return row ? toTrainingLog(row) : null;
};

export const createTrainingLogRepository = (db: Queryable): TrainingLogRepository => ({
  async list(userId, query) {
    // Los filtros por mascota o ejercicio exigen que el recurso sea accesible: si no, es como si no
    // existiera (404), no una lista vacía.
    if (query.petId !== undefined) {
      const pet = await db.query('SELECT 1 FROM pets WHERE id = $2 AND user_id = $1', [
        userId,
        query.petId,
      ]);
      if (pet.rowCount !== 1) return null;
    }
    if (query.exerciseId !== undefined) {
      const exercise = await db.query(
        'SELECT 1 FROM exercises WHERE id = $2 AND (user_id IS NULL OR user_id = $1)',
        [userId, query.exerciseId],
      );
      if (exercise.rowCount !== 1) return null;
    }

    // Las condiciones son fragmentos fijos del código; los valores siempre van como parámetros.
    const conditions = ['t.user_id = $1'];
    const values: unknown[] = [userId];
    const add = (condition: (placeholder: string) => string, ...params: unknown[]): void => {
      const placeholders = params.map((param) => {
        values.push(param);
        return `$${values.length}`;
      });
      conditions.push(condition(placeholders.join(', ')));
    };
    if (query.petId !== undefined) add((p) => `t.pet_id = ${p}`, query.petId);
    if (query.exerciseId !== undefined) add((p) => `t.exercise_id = ${p}`, query.exerciseId);
    if (query.shift !== undefined) add((p) => `t.shift = ${p}`, query.shift);
    if (query.from !== undefined) add((p) => `t.trained_on >= ${p}::date`, query.from);
    if (query.to !== undefined) add((p) => `t.trained_on <= ${p}::date`, query.to);
    if (query.cursor !== undefined) {
      // Las tres columnas se ordenan de forma descendente: la comparación de filas es la posición.
      const { trainedOn, createdAt, id } = query.cursor;
      values.push(trainedOn, createdAt, id);
      const n = values.length;
      conditions.push(
        `(t.trained_on, t.created_at, t.id) < ($${n - 2}::date, $${n - 1}::timestamptz, $${n}::uuid)`,
      );
    }
    values.push(query.limit + 1);

    const result = await db.query<TrainingLogRow>(
      `${SELECT_LOGS}
       WHERE ${conditions.join(' AND ')}
       ORDER BY t.trained_on DESC, t.created_at DESC, t.id DESC
       LIMIT $${values.length}`,
      values,
    );

    const hasMore = result.rows.length > query.limit;
    const rows = hasMore ? result.rows.slice(0, query.limit) : result.rows;
    const last = rows[rows.length - 1];
    return {
      logs: rows.map(toTrainingLog),
      nextCursor:
        hasMore && last
          ? { trainedOn: last.trained_on, createdAt: last.cursor_created_at, id: last.id }
          : null,
    };
  },

  get: (userId, logId) => fetchOwned(db, userId, logId),

  async create(userId, data) {
    // Un único INSERT ... SELECT: solo escribe si la mascota es del usuario y el nivel es accesible (de
    // un ejercicio predefinido o propio). El ejercicio se toma del propio nivel (lv.exercise_id), nunca
    // del cliente, y no se informa shift: la sesión queda sin turno (NULL).
    const result = await db.query<{ id: string }>(
      `INSERT INTO training_logs (user_id, pet_id, exercise_id, level_id, trained_on, score, notes)
       SELECT $1::uuid, p.id, lv.exercise_id, lv.id, $4::date, $5::smallint, $6::text
       FROM pets p
       JOIN exercise_levels lv ON lv.id = $3::uuid
       JOIN exercises ex ON ex.id = lv.exercise_id
       WHERE p.id = $2 AND p.user_id = $1
         AND (ex.user_id IS NULL OR ex.user_id = $1)
       RETURNING id`,
      [userId, data.petId, data.levelId, data.trainedOn, data.score, data.notes],
    );
    const id = result.rows[0]?.id;
    return id ? fetchOwned(db, userId, id) : null;
  },

  async update(userId, logId, data, allowedDates) {
    // exercise_id sigue al nivel nuevo (lv.exercise_id). Sin turno (shift NULL) se puede cambiar todo,
    // como hasta ahora. Con turno, la sentencia solo casa si la mascota y la fecha no cambian y el
    // nivel nuevo es del MISMO ejercicio; el turno no figura en el SET, así que nunca cambia.
    const result = await db.query<{ id: string }>(
      `UPDATE training_logs t
       SET pet_id = $3, level_id = lv.id, exercise_id = lv.exercise_id, trained_on = $5::date,
           score = $6, notes = $7, updated_at = now()
       FROM exercise_levels lv
       JOIN exercises ex ON ex.id = lv.exercise_id
       WHERE t.id = $2 AND t.user_id = $1
         AND lv.id = $4
         AND (ex.user_id IS NULL OR ex.user_id = $1)
         AND EXISTS (SELECT 1 FROM pets p WHERE p.id = $3 AND p.user_id = $1)
         AND (t.trained_on = $5::date OR $5::date BETWEEN $8::date AND $9::date)
         AND (t.shift IS NULL
              OR (t.pet_id = $3 AND t.trained_on = $5::date AND lv.exercise_id = t.exercise_id))
       RETURNING t.id`,
      [
        userId,
        logId,
        data.petId,
        data.levelId,
        data.trainedOn,
        data.score,
        data.notes,
        allowedDates.min,
        allowedDates.max,
      ],
    );
    const id = result.rows[0]?.id;
    return id ? fetchOwned(db, userId, id) : null;
  },

  async findLevelExerciseId(userId, levelId) {
    const result = await db.query<{ exercise_id: string }>(
      `SELECT lv.exercise_id
       FROM exercise_levels lv
       JOIN exercises ex ON ex.id = lv.exercise_id
       WHERE lv.id = $2 AND (ex.user_id IS NULL OR ex.user_id = $1)`,
      [userId, levelId],
    );
    return result.rows[0]?.exercise_id ?? null;
  },

  async delete(userId, logId) {
    const result = await db.query('DELETE FROM training_logs WHERE id = $2 AND user_id = $1', [
      userId,
      logId,
    ]);
    return (result.rowCount ?? 0) > 0;
  },

  async getStats(userId, query) {
    // Mismo criterio de acceso que el listado: una mascota o un ejercicio no accesibles son como si no
    // existieran (null → 404), no una respuesta vacía.
    const pet = await db.query('SELECT 1 FROM pets WHERE id = $2 AND user_id = $1', [
      userId,
      query.petId,
    ]);
    if (pet.rowCount !== 1) return null;
    if (query.exerciseId !== undefined) {
      const exercise = await db.query(
        'SELECT 1 FROM exercises WHERE id = $2 AND (user_id IS NULL OR user_id = $1)',
        [userId, query.exerciseId],
      );
      if (exercise.rowCount !== 1) return null;
    }

    // Condiciones fijas del código; los valores van siempre como parámetros. Solo cuentan registros con
    // puntuación (el 0 es una puntuación real y cuenta; un registro sin puntuación no es un 0). La
    // columna es NOT NULL con CHECK 0-4: la condición es una barrera más, no un filtro habitual.
    const conditions = [
      't.user_id = $1',
      't.pet_id = $2',
      't.trained_on >= $3::date',
      't.trained_on <= $4::date',
      't.score IS NOT NULL',
    ];
    const values: unknown[] = [userId, query.petId, query.from, query.to];
    if (query.exerciseId !== undefined) {
      values.push(query.exerciseId);
      conditions.push(`t.exercise_id = $${values.length}`);
    }
    if (query.shift !== undefined) {
      values.push(query.shift);
      conditions.push(`t.shift = $${values.length}`);
    }
    const where = conditions.join(' AND ');

    // Evolución: un punto por día con puntuaciones. Los días sin registros no aparecen.
    const series = await db.query<StatsPointRow>(
      `SELECT to_char(t.trained_on, 'YYYY-MM-DD') AS date,
              ROUND(AVG(t.score), 2)::float8 AS average_score,
              COUNT(*)::int AS score_count
       FROM training_logs t
       WHERE ${where}
       GROUP BY t.trained_on
       ORDER BY t.trained_on ASC`,
      values,
    );
    // Resumen semanal (lunes a domingo): trained_on es una fecha de calendario (Europe/Madrid), así que
    // date_trunc('week') sobre ella no depende de ninguna zona horaria.
    const weeks = await db.query<StatsWeekRow>(
      `SELECT to_char(date_trunc('week', t.trained_on), 'YYYY-MM-DD') AS week_start,
              COUNT(DISTINCT t.trained_on)::int AS active_days,
              COUNT(*)::int AS score_count,
              ROUND(AVG(t.score), 2)::float8 AS average_score
       FROM training_logs t
       WHERE ${where}
       GROUP BY date_trunc('week', t.trained_on)
       ORDER BY date_trunc('week', t.trained_on) ASC`,
      values,
    );

    return {
      series: series.rows.map((row) => ({
        date: row.date,
        averageScore: row.average_score,
        scoreCount: row.score_count,
      })),
      weeks: weeks.rows.map((row) => ({
        weekStart: row.week_start,
        activeDays: row.active_days,
        scoreCount: row.score_count,
        averageScore: row.average_score,
      })),
    };
  },
});
