import {
  TRAINING_SHIFTS,
  addDaysToCalendarDate,
  calendarDateInMadrid,
  isRealCalendarDate,
  trainingDateRange,
  type TrainingShift,
} from '@dog-training/shared';

// Lógica pura de fechas y turnos de la pantalla «Entrenar». Todo se calcula en Europe/Madrid a partir
// de un instante recibido por parámetro (por defecto, el actual): nunca con la zona horaria ni la hora
// local del navegador. La aritmética de calendario y el intervalo permitido salen de `shared`
// (trainingDates.ts), las mismas funciones que usa el servidor.

const madridHourFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Madrid',
  hour: '2-digit',
  hourCycle: 'h23',
});

// Hora (0–23) de un instante en Madrid, con sus cambios de horario de verano e invierno.
export const madridHour = (instant: Date = new Date()): number => {
  const hour = Number(madridHourFormat.format(instant));
  return Number.isInteger(hour) ? hour % 24 : 0;
};

// «Hoy» en Madrid (YYYY-MM-DD).
export const todayInMadrid = (instant: Date = new Date()): string => calendarDateInMadrid(instant);

export const previousDay = (date: string): string => addDaysToCalendarDate(date, -1);
export const nextDay = (date: string): string => addDaysToCalendarDate(date, 1);

// Fecha recibida de la ruta: la fecha tal cual si es una fecha de calendario real, o null si falta o no
// es válida (formato incorrecto, 2026-02-30, 2026-13-01...). La ruta decide qué hacer con el null.
export const parseRouteDate = (param: string | undefined): string | null =>
  param !== undefined && isRealCalendarDate(param) ? param : null;

export type DateStatus =
  // Entre hace 30 días y hoy, ambos incluidos: se puede registrar.
  | 'editable'
  // Posterior a hoy: no se puede registrar.
  | 'future'
  // Anterior a 30 días: no se puede registrar (se corrige desde el Historial).
  | 'too_old';

// Estado de una fecha real respecto al intervalo de registro.
export const dateStatus = (date: string, instant: Date = new Date()): DateStatus => {
  const { min, max } = trainingDateRange(instant);
  if (date > max) return 'future';
  if (date < min) return 'too_old';
  return 'editable';
};

export const isDateEditable = (date: string, instant: Date = new Date()): boolean =>
  dateStatus(date, instant) === 'editable';

// El navegador de fechas solo se mueve dentro del intervalo permitido: no hay «anterior» en el límite
// de 30 días ni «siguiente» en hoy. Una fecha fuera del intervalo puede volver a él.
export const canGoPrevious = (date: string, instant: Date = new Date()): boolean =>
  date > trainingDateRange(instant).min;

export const canGoNext = (date: string, instant: Date = new Date()): boolean =>
  date < trainingDateRange(instant).max;

export interface ResolvedRouteDate {
  // Fecha que debe mostrar la pantalla: siempre una fecha del intervalo de registro.
  date: string;
  // true si la URL no corresponde a esa fecha y hay que sustituirla (con `replace`, sin añadir entrada
  // al historial) por la de hoy: fecha mal formada o inexistente, futura o anterior a 30 días. Sin
  // parámetro (`/app/entrenar/:petId`) se muestra hoy sin redirigir.
  redirect: boolean;
}

// Regla única de la ruta `/app/entrenar/:petId/:fecha?`:
//  - sin fecha: hoy, sin redirección;
//  - fecha real dentro del intervalo (hoy y 30 días atrás, ambos incluidos): esa fecha, sin redirección;
//  - cualquier otra (inválida, futura o anterior a 30 días): hoy, CON redirección.
// Así la pantalla nunca muestra una fecha fuera del intervalo y no hay casos ambiguos.
export const resolveRouteDate = (
  param: string | undefined,
  instant: Date = new Date(),
): ResolvedRouteDate => {
  const today = todayInMadrid(instant);
  if (param === undefined) return { date: today, redirect: false };
  const date = parseRouteDate(param);
  if (date === null || dateStatus(date, instant) !== 'editable') {
    return { date: today, redirect: true };
  }
  return { date, redirect: false };
};

// Turno según la hora de Madrid, con el límite inicial incluido:
//   mañana 06:00–12:00 · tarde 12:00–20:00 · noche 20:00–06:00
// (06:00 es mañana, 12:00 es tarde y 20:00 es noche). «Casa» no tiene franja: se elige a mano y esta
// función nunca la devuelve.
export const MORNING_STARTS_AT = 6;
export const AFTERNOON_STARTS_AT = 12;
export const NIGHT_STARTS_AT = 20;

export const shiftForHour = (hour: number): Exclude<TrainingShift, 'casa'> => {
  if (hour >= MORNING_STARTS_AT && hour < AFTERNOON_STARTS_AT) return 'manana';
  if (hour >= AFTERNOON_STARTS_AT && hour < NIGHT_STARTS_AT) return 'tarde';
  return 'noche';
};

export const shiftForInstant = (instant: Date = new Date()): Exclude<TrainingShift, 'casa'> =>
  shiftForHour(madridHour(instant));

// Pestaña inicial: la del turno actual (mañana, tarde o noche) si la fecha mostrada es hoy en Madrid;
// en cualquier otro día, Casa. Casa nunca se elige por la hora: solo es la pestaña de partida de los
// días anteriores y la persona puede cambiarla a mano.
export const initialShift = (date: string, instant: Date = new Date()): TrainingShift =>
  date === todayInMadrid(instant) ? shiftForInstant(instant) : TRAINING_SHIFTS[0];
