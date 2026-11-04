import {
  API_ERROR_CODES,
  trainingDayResponseSchema,
  trainingDayScoreResponseSchema,
  type ShiftTrainingLog,
  type TrainingDay,
  type TrainingDayScoreInput,
  type TrainingDayScoreParams,
} from '@dog-training/shared';
import { apiCall, type ApiOutcome } from './api';

// Cliente de la vista diaria de entrenamiento y de la puntuación de ejercicios por turno (ver api.ts).
// El usuario sale de la sesión: nunca se envía un userId.

// Códigos de conflicto (409) que distingue la puntuación: el turno está desactivado o el ejercicio no
// está en el plan de ese turno.
export type ScoreExerciseConflict =
  typeof API_ERROR_CODES.shiftDisabled | typeof API_ERROR_CODES.exerciseNotInPlan;

const petPath = (petId: string): string => `/api/pets/${encodeURIComponent(petId)}`;

// Vista del día (cualquier fecha real YYYY-MM-DD; sin fecha, hoy en Europe/Madrid). Solo lectura.
export const getDay = (petId: string, date?: string): Promise<ApiOutcome<TrainingDay>> =>
  apiCall(
    'GET',
    date === undefined
      ? `${petPath(petId)}/day`
      : `${petPath(petId)}/day?date=${encodeURIComponent(date)}`,
    {
      parse: (body) => {
        const parsed = trainingDayResponseSchema.safeParse(body);
        return parsed.success ? parsed.data.day : undefined;
      },
    },
  );

// Crea o actualiza (idempotente) la puntuación de un ejercicio de la mascota en una fecha y un turno.
// Un 400 trae los campos afectados (`date`, `levelId`, `score` o `notes`) en `fieldErrors`.
export const scoreExercise = (
  csrfToken: string,
  params: Pick<TrainingDayScoreParams, 'petId' | 'date' | 'shift' | 'exerciseId'>,
  data: TrainingDayScoreInput,
): Promise<ApiOutcome<ShiftTrainingLog, ScoreExerciseConflict>> =>
  apiCall(
    'PUT',
    `${petPath(params.petId)}/day/${encodeURIComponent(params.date)}/shifts/${encodeURIComponent(
      params.shift,
    )}/exercises/${encodeURIComponent(params.exerciseId)}`,
    {
      csrfToken,
      body: data,
      conflictCodes: [API_ERROR_CODES.shiftDisabled, API_ERROR_CODES.exerciseNotInPlan],
      parse: (body) => {
        const parsed = trainingDayScoreResponseSchema.safeParse(body);
        return parsed.success ? parsed.data.trainingLog : undefined;
      },
    },
  );

// Quita la puntuación de un ejercicio de la mascota en una fecha y un turno (el borrado de «Entrenar»; el
// del Historial es `deleteTrainingLog`). Aplica las mismas reglas que `scoreExercise`: 404 si la mascota,
// el ejercicio o la puntuación no existen; 409 `SHIFT_DISABLED` o `EXERCISE_NOT_IN_PLAN`; 400 si la fecha
// queda fuera de hoy a 30 días atrás. Responde 204 sin cuerpo (`data` es `null`).
export const removeScore = (
  csrfToken: string,
  params: Pick<TrainingDayScoreParams, 'petId' | 'date' | 'shift' | 'exerciseId'>,
): Promise<ApiOutcome<null, ScoreExerciseConflict>> =>
  apiCall(
    'DELETE',
    `${petPath(params.petId)}/day/${encodeURIComponent(params.date)}/shifts/${encodeURIComponent(
      params.shift,
    )}/exercises/${encodeURIComponent(params.exerciseId)}`,
    {
      csrfToken,
      conflictCodes: [API_ERROR_CODES.shiftDisabled, API_ERROR_CODES.exerciseNotInPlan],
      parse: () => null,
    },
  );
