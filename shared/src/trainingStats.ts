import { z } from 'zod';
import {
  TRAINING_MAX_DAYS_BACK,
  addDaysToCalendarDate,
  calendarDateInMadrid,
  isRealCalendarDate,
} from './trainingDates.js';
import { trainingShiftSchema } from './trainingShifts.js';

// Estadísticas de una mascota. Se calculan SOLO con los registros reales de `training_logs`: la ausencia
// de registro no es un 0, así que los días y las semanas sin puntuaciones no aparecen (no se rellenan
// huecos) y ninguna media incluye valores que no existan.

// Máximo de días de calendario (ambos extremos incluidos) que abarca una consulta.
export const TRAINING_STATS_MAX_RANGE_DAYS = 366;

const queryDate = (message: string) =>
  z.string({ error: message }).refine(isRealCalendarDate, { error: message });

// Intervalo efectivo de una consulta, ambos extremos incluidos. Sin `to`, hoy en Europe/Madrid; sin
// `from`, los mismos 30 días atrás que admite «Entrenar» (TRAINING_MAX_DAYS_BACK) contados desde `to`.
export const resolveTrainingStatsRange = (
  query: { from?: string | undefined; to?: string | undefined },
  instant: Date = new Date(),
): { from: string; to: string } => {
  const to = query.to ?? calendarDateInMadrid(instant);
  const from = query.from ?? addDaysToCalendarDate(to, -TRAINING_MAX_DAYS_BACK);
  return { from, to };
};

// Motivo por el que un intervalo (con fechas reales) no es válido; null si lo es.
export const trainingStatsRangeIssue = (range: { from: string; to: string }): string | null => {
  if (range.from > range.to) return 'La fecha inicial no puede ser posterior a la final';
  if (range.from < addDaysToCalendarDate(range.to, -(TRAINING_STATS_MAX_RANGE_DAYS - 1))) {
    return `El intervalo no puede superar ${TRAINING_STATS_MAX_RANGE_DAYS} días`;
  }
  return null;
};

// Parámetros de consulta. Todos opcionales. `from` y `to` solo se validan por formato (las estadísticas
// pueden consultar el historial antiguo). `shift` filtra por ese turno; sin él se incluyen también los
// registros sin turno (igual que el listado del historial).
export const trainingStatsQuerySchema = z
  .strictObject({
    from: queryDate('La fecha inicial no es válida').optional(),
    to: queryDate('La fecha final no es válida').optional(),
    exerciseId: z.uuid({ error: 'El ejercicio no es válido' }).optional(),
    shift: trainingShiftSchema.optional(),
  })
  .superRefine((query, context) => {
    // Con las dos fechas presentes se comprueba ya aquí; si falta alguna, la ruta valida el intervalo
    // resuelto con los valores por defecto (trainingStatsRangeIssue).
    if (query.from === undefined || query.to === undefined) return;
    const issue = trainingStatsRangeIssue({ from: query.from, to: query.to });
    if (issue !== null) context.addIssue({ code: 'custom', message: issue, path: ['from'] });
  });

export type TrainingStatsQuery = z.output<typeof trainingStatsQuerySchema>;

const averageScoreSchema = z.number().min(0).max(4);

// Evolución: un punto por día con al menos una puntuación, en orden cronológico. `averageScore` es la
// media (2 decimales) de las puntuaciones de ese día y `scoreCount` cuántas la forman.
export const trainingStatsPointSchema = z.strictObject({
  date: z.string().refine(isRealCalendarDate),
  averageScore: averageScoreSchema,
  scoreCount: z.int().min(1),
});

// Resumen semanal: una entrada por semana (lunes a domingo, Europe/Madrid; `weekStart` es el lunes) con
// al menos una puntuación, en orden cronológico. Solo cuenta las puntuaciones del intervalo consultado,
// así que la primera y la última semana pueden ser parciales y `weekStart` puede ser anterior a `from`.
export const trainingStatsWeekSchema = z.strictObject({
  weekStart: z.string().refine(isRealCalendarDate),
  activeDays: z.int().min(1),
  scoreCount: z.int().min(1),
  averageScore: averageScoreSchema,
});

export const trainingStatsSchema = z.strictObject({
  from: z.string().refine(isRealCalendarDate),
  to: z.string().refine(isRealCalendarDate),
  series: z.array(trainingStatsPointSchema),
  weeks: z.array(trainingStatsWeekSchema),
});

export const trainingStatsResponseSchema = z.strictObject({ stats: trainingStatsSchema });

export type TrainingStatsPoint = z.infer<typeof trainingStatsPointSchema>;
export type TrainingStatsWeek = z.infer<typeof trainingStatsWeekSchema>;
export type TrainingStats = z.infer<typeof trainingStatsSchema>;
export type TrainingStatsResponse = z.infer<typeof trainingStatsResponseSchema>;
