import { z } from 'zod';
import { exerciseSchema } from './exercises.js';
import { isRealCalendarDate } from './trainingDates.js';
import { trainingLogSchema, trainingNotesSchema, trainingScoreSchema } from './trainingLogs.js';
import { TRAINING_SHIFTS, trainingShiftSchema, type TrainingShift } from './trainingShifts.js';

// Planificación diaria por mascota (contratos compartidos por el cliente y la API).
//
// Cada mascota tiene UN solo plan: una lista ordenada de hasta 30 ejercicios, común a los cuatro turnos
// (casa, mañana, tarde, noche). Un ejercicio se añade una vez y aparece en los cuatro turnos, en el mismo
// orden. Lo único propio de cada turno es su estado (activo o no): desactivar un turno no borra el plan
// ni su historial, solo impide guardar nuevas puntuaciones en él. Quitar un ejercicio del plan no borra
// sus registros: el plan es solo configuración.
//
// Los registros diarios son los training_logs de siempre, con un turno opcional (`shift`). Un registro
// con `shift: null` es un registro heredado «sin turno»: no se convierte nunca en un turno concreto. La
// ausencia de registro significa «sin puntuar» (`log: null`), jamás una puntuación de 0.

// Máximo de ejercicios del plan de una mascota, en total (no por turno).
export const MAX_PLAN_EXERCISES = 30;

const shiftOrder = (shift: TrainingShift): number => TRAINING_SHIFTS.indexOf(shift);

// Los cuatro turnos, cada uno una sola vez.
const hasEachShiftOnce = (items: readonly { shift: TrainingShift }[]): boolean =>
  items.length === TRAINING_SHIFTS.length &&
  new Set(items.map((item) => item.shift)).size === TRAINING_SHIFTS.length;

// Los cuatro turnos y en el orden de presentación (casa, mañana, tarde, noche).
const isInFixedOrder = (items: readonly { shift: TrainingShift }[]): boolean =>
  items.length === TRAINING_SHIFTS.length &&
  items.every((item, index) => item.shift === TRAINING_SHIFTS[index]);

const hasUniqueValues = (values: readonly string[]): boolean =>
  new Set(values).size === values.length;

const calendarDate = (message: string) =>
  z.string({ error: message }).refine(isRealCalendarDate, { error: message });

// ---------------------------------------------------------------------------------------------------
// Estado de cada turno (petición y respuesta): solo si está activo. La lista de ejercicios es común.
// ---------------------------------------------------------------------------------------------------

export const trainingPlanShiftSchema = z.strictObject({
  shift: trainingShiftSchema,
  enabled: z.boolean({ error: 'El estado del turno no es válido' }),
});

// ---------------------------------------------------------------------------------------------------
// Petición: reemplazo completo del plan (PUT). El orden de `exerciseIds` es el orden común a los cuatro
// turnos.
// ---------------------------------------------------------------------------------------------------

export const trainingPlanShiftInputSchema = trainingPlanShiftSchema;

// Objeto estricto (nada de userId ni de campos desconocidos). `exerciseIds`: como máximo 30 en total y sin
// repetir. `shifts`: los cuatro turnos exactamente una vez; se devuelven siempre en el orden de
// presentación, venga como venga en la petición.
export const trainingPlanInputSchema = z.strictObject({
  exerciseIds: z
    .array(z.uuid({ error: 'El ejercicio no es válido' }), {
      error: 'Los ejercicios no son válidos',
    })
    .max(MAX_PLAN_EXERCISES, {
      error: `El plan admite como máximo ${MAX_PLAN_EXERCISES} ejercicios`,
    })
    .refine(hasUniqueValues, { error: 'Un ejercicio no puede repetirse en el plan' }),
  shifts: z
    .array(trainingPlanShiftSchema, { error: 'Los turnos no son válidos' })
    .refine(hasEachShiftOnce, { error: 'El plan debe incluir los cuatro turnos, sin repetirlos' })
    .transform((shifts) => [...shifts].sort((a, b) => shiftOrder(a.shift) - shiftOrder(b.shift))),
});

export type TrainingPlanShiftInput = z.input<typeof trainingPlanShiftInputSchema>;
export type TrainingPlanInput = z.input<typeof trainingPlanInputSchema>;
export type TrainingPlanData = z.output<typeof trainingPlanInputSchema>;

// ---------------------------------------------------------------------------------------------------
// Respuesta: plan de una mascota (GET y PUT). Nunca incluye el propietario.
// ---------------------------------------------------------------------------------------------------

export const trainingPlanItemSchema = z.strictObject({
  id: z.uuid(),
  // Posición en el plan común (0 es el primero).
  position: z
    .int()
    .min(0)
    .max(MAX_PLAN_EXERCISES - 1),
  exercise: exerciseSchema,
});

export const trainingPlanSchema = z.strictObject({
  // Los cuatro turnos, en orden y cada uno con su estado. Se conservan aunque estén desactivados.
  shifts: z.array(trainingPlanShiftSchema).refine(isInFixedOrder, {
    error: 'El plan debe incluir los cuatro turnos en orden: casa, mañana, tarde y noche',
  }),
  // Los ejercicios comunes a los cuatro turnos: ordenados por posición (estrictamente creciente), como
  // máximo 30 y sin repetir ejercicio.
  items: z
    .array(trainingPlanItemSchema)
    .max(MAX_PLAN_EXERCISES)
    .refine((items) => hasUniqueValues(items.map((item) => item.exercise.id)), {
      error: 'Un ejercicio no puede repetirse en el plan',
    })
    .refine(
      (items) =>
        items.every((item, i) => i === 0 || item.position > (items[i - 1]?.position ?? -1)),
      {
        error: 'Las posiciones deben ser crecientes',
      },
    ),
});

export const trainingPlanResponseSchema = z.strictObject({ plan: trainingPlanSchema });

export type TrainingPlanItem = z.infer<typeof trainingPlanItemSchema>;
export type TrainingPlanShift = z.infer<typeof trainingPlanShiftSchema>;
export type TrainingPlan = z.infer<typeof trainingPlanSchema>;
export type TrainingPlanResponse = z.infer<typeof trainingPlanResponseSchema>;

// ---------------------------------------------------------------------------------------------------
// Registros con y sin turno. El esquema de sesión existente (trainingLogSchema) no cambia: aquí se le
// añade el turno para la vista diaria.
// ---------------------------------------------------------------------------------------------------

// Registro asociado a un turno.
export const shiftTrainingLogSchema = trainingLogSchema.extend({ shift: trainingShiftSchema });

// Registro heredado, anterior a los turnos o creado sin turno: `shift` es siempre null.
export const legacyTrainingLogSchema = trainingLogSchema.extend({ shift: z.null() });

export type ShiftTrainingLog = z.infer<typeof shiftTrainingLogSchema>;
export type LegacyTrainingLog = z.infer<typeof legacyTrainingLogSchema>;

// ---------------------------------------------------------------------------------------------------
// Vista diaria (GET /api/pets/:petId/day?date=). Solo lectura: no crea registros.
// ---------------------------------------------------------------------------------------------------

// `date` es opcional (por defecto, hoy en Europe/Madrid). Se puede consultar cualquier fecha: el
// intervalo de 30 días solo restringe la escritura.
export const trainingDayQuerySchema = z.strictObject({
  date: calendarDate('La fecha no es válida').optional(),
});

export const trainingDayEntrySchema = z
  .strictObject({
    exercise: exerciseSchema,
    // false: el ejercicio ya no está en el plan y solo aparece porque tiene un registro en este turno.
    planned: z.boolean(),
    // Último nivel que esta mascota usó con este ejercicio; null si no hay ninguno.
    suggestedLevelId: z.uuid().nullable(),
    // Puntuación del día en este turno, o null si está sin puntuar (nunca un 0 implícito).
    log: shiftTrainingLogSchema.nullable(),
  })
  .refine((entry) => entry.planned || entry.log !== null, {
    error: 'Un ejercicio fuera del plan solo aparece si tiene un registro',
  })
  .refine((entry) => entry.log === null || entry.log.exerciseId === entry.exercise.id, {
    error: 'El registro no corresponde al ejercicio',
  });

export const trainingDayShiftSchema = z
  .strictObject({
    shift: trainingShiftSchema,
    // Un turno desactivado se devuelve igualmente, con los ejercicios del plan y sus registros del día.
    enabled: z.boolean(),
    entries: z.array(trainingDayEntrySchema),
  })
  .refine(
    (day) => day.entries.every((entry) => entry.log === null || entry.log.shift === day.shift),
    {
      error: 'Los registros de un turno deben ser de ese turno',
    },
  )
  .refine((day) => hasUniqueValues(day.entries.map((entry) => entry.exercise.id)), {
    error: 'Un ejercicio no puede repetirse en el mismo turno',
  });

export const trainingDaySchema = z.strictObject({
  date: calendarDate('La fecha no es válida'),
  shifts: z.array(trainingDayShiftSchema).refine(isInFixedOrder, {
    error: 'La vista debe incluir los cuatro turnos en orden: casa, mañana, tarde y noche',
  }),
  // Registros del día sin turno, en un apartado aparte.
  legacyLogs: z.array(legacyTrainingLogSchema),
});

export const trainingDayResponseSchema = z.strictObject({ day: trainingDaySchema });

export type TrainingDayQuery = z.output<typeof trainingDayQuerySchema>;
export type TrainingDayEntry = z.infer<typeof trainingDayEntrySchema>;
export type TrainingDayShift = z.infer<typeof trainingDayShiftSchema>;
export type TrainingDay = z.infer<typeof trainingDaySchema>;
export type TrainingDayResponse = z.infer<typeof trainingDayResponseSchema>;

// ---------------------------------------------------------------------------------------------------
// Puntuar un ejercicio en un turno y fecha (PUT /api/pets/:petId/day/:date/shifts/:shift/exercises/:id).
// Idempotente: crea el registro o actualiza el existente de esa mascota, ejercicio, fecha y turno.
// ---------------------------------------------------------------------------------------------------

// Solo el nivel, la puntuación y las observaciones: mascota, fecha, turno y ejercicio van en la ruta y
// no se pueden cambiar. Objeto estricto (nada de userId, petId, exerciseId ni shift en el cuerpo).
export const trainingDayScoreInputSchema = z.strictObject({
  levelId: z.uuid({ error: 'Selecciona un nivel' }),
  score: trainingScoreSchema,
  notes: trainingNotesSchema,
});

// Parámetros de ruta. El intervalo de fechas (hoy – 30 días) lo aplica el servidor al CREAR; aquí solo
// se valida el formato.
export const trainingDayScoreParamsSchema = z.strictObject({
  petId: z.uuid(),
  date: calendarDate('La fecha no es válida'),
  shift: trainingShiftSchema,
  exerciseId: z.uuid(),
});

export const trainingDayScoreResponseSchema = z.strictObject({
  trainingLog: shiftTrainingLogSchema,
});

export type TrainingDayScoreInput = z.input<typeof trainingDayScoreInputSchema>;
export type TrainingDayScoreData = z.output<typeof trainingDayScoreInputSchema>;
export type TrainingDayScoreParams = z.infer<typeof trainingDayScoreParamsSchema>;
export type TrainingDayScoreResponse = z.infer<typeof trainingDayScoreResponseSchema>;
