// Fechas de calendario de los registros de entrenamiento (Fase 4).
//
// Un día de entrenamiento es una fecha de calendario `YYYY-MM-DD` en la zona horaria Europe/Madrid
// (con sus cambios de horario de verano e invierno). Nunca se deriva de la hora UTC ni de la zona del
// navegador: «hoy» se calcula siempre con `calendarDateInMadrid`, y la aritmética de días se hace
// sobre el calendario (UTC solo como contenedor de año-mes-día, sin horas), así que no hay saltos de
// 23 o 25 horas que desplacen el día.

export const TRAINING_TIME_ZONE = 'Europe/Madrid';
// Días hacia atrás permitidos, además de hoy (30 días atrás y hoy, ambos incluidos).
export const TRAINING_MAX_DAYS_BACK = 30;

const madridDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TRAINING_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// Fecha de calendario (YYYY-MM-DD) que corresponde a un instante en Europe/Madrid.
export const calendarDateInMadrid = (instant: Date = new Date()): string => {
  const parts = madridDateFormat.formatToParts(instant);
  const part = (type: string): string => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

// ¿Es una fecha de calendario real con formato YYYY-MM-DD? (rechaza 2026-02-30, 2026-13-01...)
export const isRealCalendarDate = (value: string): boolean => {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
};

// Suma días a una fecha de calendario válida (aritmética pura de calendario).
export const addDaysToCalendarDate = (value: string, days: number): string => {
  const match = DATE_PATTERN.exec(value);
  if (!match) throw new RangeError('Fecha de calendario no válida');
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  const pad = (n: number, width: number): string => String(n).padStart(width, '0');
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
};

// Intervalo permitido para registrar sesiones, ambos extremos incluidos: de hace 30 días a hoy.
export const trainingDateRange = (instant: Date = new Date()): { min: string; max: string } => {
  const max = calendarDateInMadrid(instant);
  return { min: addDaysToCalendarDate(max, -TRAINING_MAX_DAYS_BACK), max };
};
