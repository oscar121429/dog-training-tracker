import { describe, expect, it } from 'vitest';
import {
  canGoNext,
  canGoPrevious,
  dateStatus,
  initialShift,
  isDateEditable,
  madridHour,
  nextDay,
  parseRouteDate,
  resolveRouteDate,
  previousDay,
  shiftForHour,
  shiftForInstant,
  todayInMadrid,
} from './trainingDate';

const at = (iso: string) => new Date(iso);
// Mediodía en Madrid del 4 de noviembre de 2026 (UTC+1).
const NOW = at('2026-11-04T11:00:00Z');

describe('hora y día de Madrid', () => {
  it('madridHour usa la hora de Madrid, no la de UTC ni la del navegador', () => {
    expect(madridHour(at('2026-11-04T11:00:00Z'))).toBe(12); // invierno, UTC+1
    expect(madridHour(at('2026-07-14T11:00:00Z'))).toBe(13); // verano, UTC+2
  });

  it('la medianoche de Madrid es la hora 0, no 24', () => {
    expect(madridHour(at('2026-11-03T23:00:00Z'))).toBe(0);
    expect(madridHour(at('2026-07-14T22:00:00Z'))).toBe(0);
  });

  it('todayInMadrid cambia de día a medianoche de Madrid', () => {
    expect(todayInMadrid(at('2026-11-04T22:59:59Z'))).toBe('2026-11-04');
    expect(todayInMadrid(at('2026-11-04T23:00:00Z'))).toBe('2026-11-05');
    expect(todayInMadrid(at('2026-07-14T21:59:59Z'))).toBe('2026-07-14');
    expect(todayInMadrid(at('2026-07-14T22:00:00Z'))).toBe('2026-07-15');
  });
});

describe('previousDay y nextDay', () => {
  it('avanzan y retroceden un día', () => {
    expect(previousDay('2026-11-04')).toBe('2026-11-03');
    expect(nextDay('2026-11-04')).toBe('2026-11-05');
  });

  it('cruzan el fin de mes', () => {
    expect(previousDay('2026-12-01')).toBe('2026-11-30');
    expect(nextDay('2026-10-31')).toBe('2026-11-01');
  });

  it('cruzan el fin de año', () => {
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
    expect(previousDay('2027-01-01')).toBe('2026-12-31');
  });

  it('respetan febrero, también en año bisiesto', () => {
    expect(nextDay('2027-02-28')).toBe('2027-03-01');
    expect(nextDay('2028-02-28')).toBe('2028-02-29');
    expect(previousDay('2028-03-01')).toBe('2028-02-29');
  });

  it('no se desplazan en los cambios de hora', () => {
    expect(nextDay('2026-03-28')).toBe('2026-03-29');
    expect(nextDay('2026-03-29')).toBe('2026-03-30');
    expect(nextDay('2026-10-24')).toBe('2026-10-25');
    expect(nextDay('2026-10-25')).toBe('2026-10-26');
    expect(previousDay('2026-10-26')).toBe('2026-10-25');
  });
});

describe('parseRouteDate', () => {
  it('devuelve la fecha si es real', () => {
    expect(parseRouteDate('2026-11-04')).toBe('2026-11-04');
    expect(parseRouteDate('2028-02-29')).toBe('2028-02-29');
  });

  it('devuelve null si falta', () => {
    expect(parseRouteDate(undefined)).toBeNull();
  });

  it.each([
    '',
    'hoy',
    '2026-02-30',
    '2027-02-29',
    '2026-13-01',
    '2026-00-10',
    '2026-11-00',
    '2026-11-31',
    '2026-1-4',
    '04-11-2026',
    '2026/11/04',
    '2026-11-04T10:00',
    ' 2026-11-04',
    '2026-11-04 ',
    '20261104',
  ])('rechaza %j', (value) => {
    expect(parseRouteDate(value)).toBeNull();
  });
});

describe('intervalo de registro (hoy y 30 días anteriores)', () => {
  it('hoy es editable', () => {
    expect(dateStatus('2026-11-04', NOW)).toBe('editable');
    expect(isDateEditable('2026-11-04', NOW)).toBe(true);
  });

  it('hace 30 días es editable y hace 31 es demasiado antigua', () => {
    expect(dateStatus('2026-10-05', NOW)).toBe('editable');
    expect(dateStatus('2026-10-04', NOW)).toBe('too_old');
    expect(isDateEditable('2026-10-04', NOW)).toBe(false);
  });

  it('mañana es futura', () => {
    expect(dateStatus('2026-11-05', NOW)).toBe('future');
    expect(isDateEditable('2026-11-05', NOW)).toBe(false);
  });

  it('el límite se mueve con el día de Madrid, no con el de UTC', () => {
    // 23:30 UTC del 4 ya es el 5 en Madrid: el 5 es hoy y el 6 es futuro.
    const late = at('2026-11-04T23:30:00Z');
    expect(dateStatus('2026-11-05', late)).toBe('editable');
    expect(dateStatus('2026-11-06', late)).toBe('future');
    expect(dateStatus('2026-10-05', late)).toBe('too_old');
  });

  it('el intervalo cruza el cambio de año', () => {
    const newYear = at('2027-01-10T12:00:00Z');
    expect(dateStatus('2026-12-11', newYear)).toBe('editable');
    expect(dateStatus('2026-12-10', newYear)).toBe('too_old');
  });
});

describe('navegación entre fechas', () => {
  it('no se puede ir más allá de hoy ni de los 30 días', () => {
    expect(canGoNext('2026-11-04', NOW)).toBe(false);
    expect(canGoNext('2026-11-03', NOW)).toBe(true);
    expect(canGoPrevious('2026-10-05', NOW)).toBe(false);
    expect(canGoPrevious('2026-10-06', NOW)).toBe(true);
  });

  it('una fecha fuera del intervalo solo puede volver hacia él', () => {
    expect(canGoNext('2026-10-01', NOW)).toBe(true);
    expect(canGoPrevious('2026-10-01', NOW)).toBe(false);
    expect(canGoPrevious('2026-11-20', NOW)).toBe(true);
    expect(canGoNext('2026-11-20', NOW)).toBe(false);
  });
});

describe('resolveRouteDate', () => {
  it('sin fecha: hoy, sin redirigir', () => {
    expect(resolveRouteDate(undefined, NOW)).toEqual({ date: '2026-11-04', redirect: false });
  });

  it('hoy y los 30 días anteriores: acceso normal', () => {
    expect(resolveRouteDate('2026-11-04', NOW)).toEqual({ date: '2026-11-04', redirect: false });
    expect(resolveRouteDate('2026-10-20', NOW)).toEqual({ date: '2026-10-20', redirect: false });
    expect(resolveRouteDate('2026-10-05', NOW)).toEqual({ date: '2026-10-05', redirect: false });
  });

  it('fecha futura: redirige a hoy', () => {
    expect(resolveRouteDate('2026-11-05', NOW)).toEqual({ date: '2026-11-04', redirect: true });
    expect(resolveRouteDate('2030-01-01', NOW)).toEqual({ date: '2026-11-04', redirect: true });
  });

  it('anterior a 30 días: redirige a hoy', () => {
    expect(resolveRouteDate('2026-10-04', NOW)).toEqual({ date: '2026-11-04', redirect: true });
    expect(resolveRouteDate('2020-01-01', NOW)).toEqual({ date: '2026-11-04', redirect: true });
  });

  it.each(['', 'hoy', '2026-02-30', '2026-13-01', '04-11-2026', ' 2026-11-04'])(
    'fecha inválida %j: redirige a hoy',
    (value) => {
      expect(resolveRouteDate(value, NOW)).toEqual({ date: '2026-11-04', redirect: true });
    },
  );

  it('«hoy» y los límites se calculan con el día de Madrid, no con el de UTC', () => {
    const late = at('2026-11-04T23:30:00Z'); // ya es 5 de noviembre en Madrid
    expect(resolveRouteDate('2026-11-05', late)).toEqual({ date: '2026-11-05', redirect: false });
    expect(resolveRouteDate('2026-11-06', late)).toEqual({ date: '2026-11-05', redirect: true });
    expect(resolveRouteDate('2026-10-05', late)).toEqual({ date: '2026-11-05', redirect: true });
    expect(resolveRouteDate(undefined, late)).toEqual({ date: '2026-11-05', redirect: false });
  });

  it('el resultado siempre está dentro del intervalo de registro', () => {
    for (const param of [undefined, '', '2026-11-05', '2026-10-04', '2026-10-05', '2026-11-04']) {
      expect(isDateEditable(resolveRouteDate(param, NOW).date, NOW)).toBe(true);
    }
  });
});

describe('shiftForHour', () => {
  it.each([
    [0, 'noche'],
    [5, 'noche'],
    [6, 'manana'],
    [11, 'manana'],
    [12, 'tarde'],
    [19, 'tarde'],
    [20, 'noche'],
    [23, 'noche'],
  ] as const)('a las %i h es %s', (hour, shift) => {
    expect(shiftForHour(hour)).toBe(shift);
  });

  it('nunca devuelve casa', () => {
    for (let hour = 0; hour < 24; hour += 1) expect(shiftForHour(hour)).not.toBe('casa');
  });
});

describe('shiftForInstant e initialShift', () => {
  it('usa la hora de Madrid en invierno (UTC+1) con límites exactos', () => {
    expect(shiftForInstant(at('2026-11-04T04:59:59Z'))).toBe('noche'); // 05:59:59
    expect(shiftForInstant(at('2026-11-04T05:00:00Z'))).toBe('manana'); // 06:00
    expect(shiftForInstant(at('2026-11-04T10:59:59Z'))).toBe('manana'); // 11:59:59
    expect(shiftForInstant(at('2026-11-04T11:00:00Z'))).toBe('tarde'); // 12:00
    expect(shiftForInstant(at('2026-11-04T18:59:59Z'))).toBe('tarde'); // 19:59:59
    expect(shiftForInstant(at('2026-11-04T19:00:00Z'))).toBe('noche'); // 20:00
  });

  it('usa la hora de Madrid en verano (UTC+2) con límites exactos', () => {
    expect(shiftForInstant(at('2026-07-14T03:59:59Z'))).toBe('noche'); // 05:59:59
    expect(shiftForInstant(at('2026-07-14T04:00:00Z'))).toBe('manana'); // 06:00
    expect(shiftForInstant(at('2026-07-14T09:59:59Z'))).toBe('manana'); // 11:59:59
    expect(shiftForInstant(at('2026-07-14T10:00:00Z'))).toBe('tarde'); // 12:00
    expect(shiftForInstant(at('2026-07-14T17:59:59Z'))).toBe('tarde'); // 19:59:59
    expect(shiftForInstant(at('2026-07-14T18:00:00Z'))).toBe('noche'); // 20:00
  });

  it('el mismo instante UTC cambia de turno según el horario de Madrid', () => {
    // 04:30 UTC: 05:30 en invierno (noche) y 06:30 en verano (mañana).
    expect(shiftForInstant(at('2026-11-04T04:30:00Z'))).toBe('noche');
    expect(shiftForInstant(at('2026-07-14T04:30:00Z'))).toBe('manana');
    // 10:30 UTC: 11:30 en invierno (mañana) y 12:30 en verano (tarde).
    expect(shiftForInstant(at('2026-11-04T10:30:00Z'))).toBe('manana');
    expect(shiftForInstant(at('2026-07-14T10:30:00Z'))).toBe('tarde');
    // 18:30 UTC: 19:30 en invierno (tarde) y 20:30 en verano (noche).
    expect(shiftForInstant(at('2026-11-04T18:30:00Z'))).toBe('tarde');
    expect(shiftForInstant(at('2026-07-14T18:30:00Z'))).toBe('noche');
  });

  it('con el cambio a horario de verano (29 de marzo de 2026) las horas siguen el reloj de Madrid', () => {
    // 00:59 UTC = 01:59 en Madrid (antes del salto); 01:00 UTC = 03:00 (después).
    expect(madridHour(at('2026-03-29T00:59:59Z'))).toBe(1);
    expect(madridHour(at('2026-03-29T01:00:00Z'))).toBe(3);
    expect(shiftForInstant(at('2026-03-29T00:59:59Z'))).toBe('noche');
    expect(shiftForInstant(at('2026-03-29T01:00:00Z'))).toBe('noche');
    // Ya con UTC+2: 03:59:59 UTC = 05:59:59 (noche); 04:00 UTC = 06:00 (mañana).
    expect(shiftForInstant(at('2026-03-29T03:59:59Z'))).toBe('noche');
    expect(shiftForInstant(at('2026-03-29T04:00:00Z'))).toBe('manana');
    expect(shiftForInstant(at('2026-03-29T09:59:59Z'))).toBe('manana'); // 11:59:59
    expect(shiftForInstant(at('2026-03-29T10:00:00Z'))).toBe('tarde'); // 12:00
    expect(shiftForInstant(at('2026-03-29T17:59:59Z'))).toBe('tarde'); // 19:59:59
    expect(shiftForInstant(at('2026-03-29T18:00:00Z'))).toBe('noche'); // 20:00
    // El día anterior sigue en UTC+1: 06:00 son las 05:00 UTC.
    expect(shiftForInstant(at('2026-03-28T04:59:59Z'))).toBe('noche');
    expect(shiftForInstant(at('2026-03-28T05:00:00Z'))).toBe('manana');
  });

  it('con el cambio a horario de invierno (25 de octubre de 2026) las horas siguen el reloj de Madrid', () => {
    // 00:59 UTC = 02:59 (CEST); 01:00 UTC = 02:00 (CET): la hora 2 se repite.
    expect(madridHour(at('2026-10-25T00:59:59Z'))).toBe(2);
    expect(madridHour(at('2026-10-25T01:00:00Z'))).toBe(2);
    // Ya con UTC+1: 04:59:59 UTC = 05:59:59 (noche); 05:00 UTC = 06:00 (mañana).
    expect(shiftForInstant(at('2026-10-25T04:59:59Z'))).toBe('noche');
    expect(shiftForInstant(at('2026-10-25T05:00:00Z'))).toBe('manana');
    expect(shiftForInstant(at('2026-10-25T10:59:59Z'))).toBe('manana'); // 11:59:59
    expect(shiftForInstant(at('2026-10-25T11:00:00Z'))).toBe('tarde'); // 12:00
    expect(shiftForInstant(at('2026-10-25T18:59:59Z'))).toBe('tarde'); // 19:59:59
    expect(shiftForInstant(at('2026-10-25T19:00:00Z'))).toBe('noche'); // 20:00
    // El día anterior sigue en UTC+2: 06:00 son las 04:00 UTC.
    expect(shiftForInstant(at('2026-10-24T03:59:59Z'))).toBe('noche');
    expect(shiftForInstant(at('2026-10-24T04:00:00Z'))).toBe('manana');
  });

  it('el día de Madrid y el turno son coherentes cerca de la medianoche', () => {
    const instant = at('2026-11-04T23:30:00Z'); // 00:30 del 5 en Madrid
    expect(todayInMadrid(instant)).toBe('2026-11-05');
    expect(shiftForInstant(instant)).toBe('noche');
    expect(initialShift('2026-11-05', instant)).toBe('noche');
    expect(initialShift('2026-11-04', instant)).toBe('casa');
  });

  it('initialShift: el turno actual si es hoy y Casa en cualquier otro día', () => {
    expect(initialShift('2026-11-04', at('2026-11-04T10:59:59Z'))).toBe('manana'); // 11:59:59
    expect(initialShift('2026-11-04', NOW)).toBe('tarde'); // 12:00
    expect(initialShift('2026-11-04', at('2026-11-04T19:00:00Z'))).toBe('noche'); // 20:00
    expect(initialShift('2026-11-03', NOW)).toBe('casa');
    expect(initialShift('2026-10-05', NOW)).toBe('casa');
  });

  it('Casa nunca se selecciona por la hora, a ninguna hora del día', () => {
    for (let hour = 0; hour < 24; hour += 1) {
      const instant = at(`2026-11-04T${String(hour).padStart(2, '0')}:00:00Z`);
      expect(shiftForInstant(instant)).not.toBe('casa');
      expect(initialShift(todayInMadrid(instant), instant)).not.toBe('casa');
    }
  });
});
