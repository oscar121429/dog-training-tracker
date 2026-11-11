import {
  addDaysToCalendarDate,
  TRAINING_STATS_MAX_RANGE_DAYS,
  type TrainingStats,
} from '@dog-training/shared';
import { todayInMadrid } from './trainingDate';

// Formato y periodos de la pantalla de estadísticas (español).

export interface StatsPeriod {
  value: string;
  label: string;
  // Días hacia atrás desde hoy (el intervalo incluye ambos extremos).
  daysBack: number;
}

// El primero es el periodo inicial. El último es el máximo que admite la API (366 días en total).
export const STATS_PERIODS: readonly StatsPeriod[] = [
  { value: '30', label: 'Últimos 30 días', daysBack: 30 },
  { value: '90', label: 'Últimos 90 días', daysBack: 90 },
  { value: '180', label: 'Últimos 6 meses', daysBack: 180 },
  { value: '365', label: 'Último año', daysBack: TRAINING_STATS_MAX_RANGE_DAYS - 1 },
];

export const DEFAULT_STATS_PERIOD = STATS_PERIODS[0] as StatsPeriod;

// Intervalo de un periodo, de hoy (Europe/Madrid) hacia atrás.
export const statsRangeFor = (
  period: StatsPeriod,
  instant: Date = new Date(),
): { from: string; to: string } => {
  const to = todayInMadrid(instant);
  return { from: addDaysToCalendarDate(to, -period.daysBack), to };
};

const utcDate = (value: string): Date => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1));
};

// Días de calendario entre dos fechas YYYY-MM-DD (b - a).
export const daysBetween = (a: string, b: string): number =>
  Math.round((utcDate(b).getTime() - utcDate(a).getTime()) / 86_400_000);

// «26 oct» (con año si se pide, «26 oct 2026»). Se formatea en UTC para no desplazar el día.
export const formatShortDate = (value: string, withYear = false): string =>
  new Intl.DateTimeFormat('es-ES', {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  })
    .format(utcDate(value))
    .replace(/\./g, '');

// Media con hasta dos decimales y coma decimal: «2,33», «4».
export const formatAverage = (value: number): string =>
  new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(value);

// «26 oct – 1 nov» para la semana que empieza el lunes `weekStart`.
export const formatWeekRange = (weekStart: string): string =>
  `${formatShortDate(weekStart)} – ${formatShortDate(addDaysToCalendarDate(weekStart, 6))}`;

export const pluralize = (count: number, singular: string, plural: string): string =>
  `${count} ${count === 1 ? singular : plural}`;

// Totales de un periodo a partir de su evolución diaria (los mismos para el Inicio y para Estadísticas):
// total de puntuaciones, días con actividad y media ponderada por el número de puntuaciones de cada día.
// Sin puntuaciones la media es `null` (nunca un 0 inventado).
export const summarizeStats = (stats: Pick<TrainingStats, 'series'>) => {
  const scores = stats.series.reduce((sum, point) => sum + point.scoreCount, 0);
  const days = stats.series.length;
  const total = stats.series.reduce((sum, point) => sum + point.averageScore * point.scoreCount, 0);
  return {
    scores,
    days,
    average: scores === 0 ? null : Math.round((total / scores) * 100) / 100,
  };
};
