import { z } from 'zod';
import { EXERCISE_DIFFICULTIES } from './exercises.js';
import { isRealCalendarDate, trainingDateRange } from './trainingDates.js';
import { optionalText } from './text.js';
import { trainingShiftSchema } from './trainingShifts.js';

// Registros de entrenamiento (Fase 4). Los mismos esquemas validan el formulario del cliente y la API.
//
// Una sesión asocia una mascota con un NIVEL de un ejercicio (el ejercicio se deriva del nivel en el
// servidor), un día de calendario (Europe/Madrid, de hace 30 días a hoy), una puntuación de 0 a 4 y
// unas observaciones opcionales. Se permiten varias sesiones de la misma mascota, ejercicio y nivel el
// mismo día. La ausencia de sesión NO equivale a una puntuación de 0.

export const TRAINING_LOG_NOTES_MAX_LENGTH = 1000;
export const TRAINING_LOG_DEFAULT_PAGE_SIZE = 20;
export const TRAINING_LOG_MAX_PAGE_SIZE = 50;

export const TRAINING_SCORES = [0, 1, 2, 3, 4] as const;
export type TrainingScore = (typeof TRAINING_SCORES)[number];

export const TRAINING_SCORE_DESCRIPTIONS: Record<TrainingScore, string> = {
  0: 'No lo consigue, incluso con ayuda',
  1: 'Necesita mucha ayuda',
  2: 'Necesita ayuda parcial',
  3: 'Casi siempre lo consigue, con algunos fallos',
  4: 'Cumple el criterio de éxito del nivel',
};

const SCORE_MESSAGE = 'La puntuación debe ser un número entero de 0 a 4';

// Puntuación de 0 a 4 y observaciones opcionales: las comparten el alta y la edición de sesiones y la
// puntuación diaria por turno (trainingPlan.ts).
export const trainingScoreSchema = z
  .int({ error: SCORE_MESSAGE })
  .min(0, { error: SCORE_MESSAGE })
  .max(4, { error: SCORE_MESSAGE });

export const trainingNotesSchema = optionalText(
  TRAINING_LOG_NOTES_MAX_LENGTH,
  `Las observaciones no pueden superar los ${TRAINING_LOG_NOTES_MAX_LENGTH} caracteres`,
);

const INVALID_DATE = 'La fecha no es válida';

// Motivo por el que una fecha no se puede asignar a una sesión (null si es válida): formato o fecha
// inexistente, futura o anterior a 30 días. Usa el reloj en el momento de llamar (nunca en la carga del
// módulo). Es la regla para ALTAS y para CAMBIAR la fecha de una sesión existente.
export const trainingDateIssue = (value: string, instant: Date = new Date()): string | null => {
  if (!isRealCalendarDate(value)) return INVALID_DATE;
  const { min, max } = trainingDateRange(instant);
  if (value > max) return 'La fecha no puede ser futura';
  if (value < min) return 'La fecha no puede ser anterior a 30 días';
  return null;
};

// Alta: la fecha debe estar entre hace 30 días y hoy. El servidor repite siempre esta comprobación.
const trainedOnSchema = z
  .string({ error: INVALID_DATE })
  .trim()
  .superRefine((value, context) => {
    const issue = trainingDateIssue(value);
    if (issue !== null) context.addIssue({ code: 'custom', message: issue });
  });

// Edición: aquí solo se valida el FORMATO. El intervalo se exige únicamente si la fecha cambia respecto
// a la guardada (el servidor la lee de la base de datos; ver rutas y repositorio): así se pueden editar
// la puntuación y las observaciones de una sesión de más de 30 días sin falsear su fecha.
const trainedOnFormatSchema = z
  .string({ error: INVALID_DATE })
  .trim()
  .refine(isRealCalendarDate, { error: INVALID_DATE });

const trainingLogFields = <D extends z.ZodType<string>>(trainedOn: D) =>
  z.strictObject({
    petId: z.uuid({ error: 'Selecciona una mascota' }),
    levelId: z.uuid({ error: 'Selecciona un nivel' }),
    trainedOn,
    score: trainingScoreSchema,
    notes: trainingNotesSchema,
  });

// Datos de una sesión nueva. Objeto estricto: se rechaza cualquier campo desconocido (p. ej. un userId o
// un exerciseId enviados por el cliente).
export const trainingLogInputSchema = trainingLogFields(trainedOnSchema);

// Datos al editar una sesión: mismos campos, pero la fecha solo se valida por formato (ver arriba).
export const trainingLogEditSchema = trainingLogFields(trainedOnFormatSchema);

export type TrainingLogInput = z.input<typeof trainingLogInputSchema>;
export type TrainingLogData = z.output<typeof trainingLogInputSchema>;

// Sesión tal como la devuelve la API. Nunca incluye el identificador del propietario. `shift` es el
// turno (casa, manana, tarde, noche) o null: los registros heredados y los creados con «Registrar
// sesión» no tienen turno y nunca se les asigna uno. En los registros con turno solo se pueden editar el
// nivel, la puntuación y las observaciones; en trainingPlan.ts hay versiones especializadas (con turno
// obligatorio o siempre null).
export const trainingLogSchema = z.strictObject({
  id: z.uuid(),
  petId: z.uuid(),
  petName: z.string().min(1),
  exerciseId: z.uuid(),
  exerciseName: z.string().min(1),
  levelId: z.uuid(),
  difficulty: z.enum(EXERCISE_DIFFICULTIES),
  shift: trainingShiftSchema.nullable(),
  trainedOn: z.string().min(1),
  score: z.int().min(0).max(4),
  notes: z.string().nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const trainingLogResponseSchema = z.strictObject({ trainingLog: trainingLogSchema });
export const trainingLogListResponseSchema = z.strictObject({
  trainingLogs: z.array(trainingLogSchema),
  // Cursor opaco de la página siguiente; null si no hay más.
  nextCursor: z.string().min(1).nullable(),
});

export type TrainingLog = z.infer<typeof trainingLogSchema>;
export type TrainingLogResponse = z.infer<typeof trainingLogResponseSchema>;
export type TrainingLogListResponse = z.infer<typeof trainingLogListResponseSchema>;

// Parámetros de consulta del historial. Todos opcionales; los de fecha son solo de formato (el
// historial puede ser más antiguo que el intervalo en el que se pueden registrar sesiones).
const queryDate = (message: string) =>
  z.string({ error: message }).refine(isRealCalendarDate, { error: message });

export const trainingLogListQuerySchema = z
  .strictObject({
    petId: z.uuid({ error: 'La mascota no es válida' }).optional(),
    exerciseId: z.uuid({ error: 'El ejercicio no es válido' }).optional(),
    // Solo registros de ese turno. Los registros sin turno aparecen en el listado sin este filtro.
    shift: trainingShiftSchema.optional(),
    from: queryDate('La fecha inicial no es válida').optional(),
    to: queryDate('La fecha final no es válida').optional(),
    limit: z
      .string({ error: 'El límite no es válido' })
      .regex(/^\d{1,3}$/, { error: 'El límite no es válido' })
      .transform(Number)
      .refine((value) => value >= 1 && value <= TRAINING_LOG_MAX_PAGE_SIZE, {
        error: `El límite debe estar entre 1 y ${TRAINING_LOG_MAX_PAGE_SIZE}`,
      })
      .optional(),
    cursor: z.string({ error: 'El cursor no es válido' }).min(1).max(300).optional(),
  })
  .refine((query) => query.from === undefined || query.to === undefined || query.from <= query.to, {
    error: 'La fecha inicial no puede ser posterior a la final',
    path: ['from'],
  });

export type TrainingLogListQuery = z.output<typeof trainingLogListQuerySchema>;
