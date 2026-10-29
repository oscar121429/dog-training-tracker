import { describe, expect, it } from 'vitest';
import {
  addDaysToCalendarDate,
  calendarDateInMadrid,
  isRealCalendarDate,
  trainingDateRange,
} from './trainingDates.js';

const at = (iso: string) => new Date(iso);

describe('calendarDateInMadrid', () => {
  it('usa el día de Madrid, no el de UTC', () => {
    // 23:30 UTC del 28 de octubre es la 00:30 del 29 en Madrid (UTC+1).
    expect(calendarDateInMadrid(at('2026-10-28T23:30:00Z'))).toBe('2026-10-29');
    // En verano (UTC+2) la medianoche de Madrid son las 22:00 UTC.
    expect(calendarDateInMadrid(at('2026-07-14T21:59:59Z'))).toBe('2026-07-14');
    expect(calendarDateInMadrid(at('2026-07-14T22:00:00Z'))).toBe('2026-07-15');
  });

  it('respeta el cambio a horario de verano (29 de marzo de 2026)', () => {
    expect(calendarDateInMadrid(at('2026-03-28T22:59:59Z'))).toBe('2026-03-28');
    expect(calendarDateInMadrid(at('2026-03-28T23:00:00Z'))).toBe('2026-03-29');
    // A las 01:00 UTC el reloj pasa de las 02:00 a las 03:00: sigue siendo el mismo día.
    expect(calendarDateInMadrid(at('2026-03-29T00:59:59Z'))).toBe('2026-03-29');
    expect(calendarDateInMadrid(at('2026-03-29T01:00:00Z'))).toBe('2026-03-29');
    // Ya con UTC+2, la medianoche es a las 22:00 UTC.
    expect(calendarDateInMadrid(at('2026-03-29T21:59:59Z'))).toBe('2026-03-29');
    expect(calendarDateInMadrid(at('2026-03-29T22:00:00Z'))).toBe('2026-03-30');
  });

  it('respeta el cambio a horario de invierno (25 de octubre de 2026)', () => {
    expect(calendarDateInMadrid(at('2026-10-24T21:59:59Z'))).toBe('2026-10-24');
    expect(calendarDateInMadrid(at('2026-10-24T22:00:00Z'))).toBe('2026-10-25');
    // El día del cambio dura 25 horas: la medianoche siguiente es a las 23:00 UTC.
    expect(calendarDateInMadrid(at('2026-10-25T22:59:59Z'))).toBe('2026-10-25');
    expect(calendarDateInMadrid(at('2026-10-25T23:00:00Z'))).toBe('2026-10-26');
  });

  it('cambia de año en Madrid', () => {
    expect(calendarDateInMadrid(at('2026-12-31T22:59:59Z'))).toBe('2026-12-31');
    expect(calendarDateInMadrid(at('2026-12-31T23:00:00Z'))).toBe('2027-01-01');
  });
});

describe('isRealCalendarDate', () => {
  it('acepta fechas reales, incluido el 29 de febrero de un año bisiesto', () => {
    expect(isRealCalendarDate('2026-10-29')).toBe(true);
    expect(isRealCalendarDate('2028-02-29')).toBe(true);
  });

  it('rechaza fechas inexistentes y formatos distintos de YYYY-MM-DD', () => {
    for (const value of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '29/10/2026']) {
      expect(isRealCalendarDate(value)).toBe(false);
    }
    expect(isRealCalendarDate('2026-1-5')).toBe(false);
    expect(isRealCalendarDate('')).toBe(false);
  });
});

describe('addDaysToCalendarDate', () => {
  it('suma y resta días en el calendario', () => {
    expect(addDaysToCalendarDate('2026-10-29', -30)).toBe('2026-09-29');
    expect(addDaysToCalendarDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysToCalendarDate('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDaysToCalendarDate('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDaysToCalendarDate('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('no se altera al cruzar un cambio de horario', () => {
    expect(addDaysToCalendarDate('2026-03-30', -1)).toBe('2026-03-29');
    expect(addDaysToCalendarDate('2026-03-29', -1)).toBe('2026-03-28');
    expect(addDaysToCalendarDate('2026-10-26', -1)).toBe('2026-10-25');
    expect(addDaysToCalendarDate('2026-10-25', -1)).toBe('2026-10-24');
  });

  it('rechaza una fecha de partida no válida', () => {
    expect(() => addDaysToCalendarDate('2026-02-30x', 1)).toThrow(RangeError);
  });
});

describe('trainingDateRange', () => {
  it('va de hace 30 días a hoy, ambos incluidos', () => {
    expect(trainingDateRange(at('2026-10-29T10:00:00Z'))).toEqual({
      min: '2026-09-29',
      max: '2026-10-29',
    });
  });

  it('se calcula con el día de Madrid cuando difiere del de UTC', () => {
    expect(trainingDateRange(at('2026-10-28T23:30:00Z'))).toEqual({
      min: '2026-09-29',
      max: '2026-10-29',
    });
  });

  it('en los días de cambio de hora conserva exactamente 30 días de calendario', () => {
    expect(trainingDateRange(at('2026-03-29T10:00:00Z'))).toEqual({
      min: '2026-02-27',
      max: '2026-03-29',
    });
    expect(trainingDateRange(at('2026-10-25T10:00:00Z'))).toEqual({
      min: '2026-09-25',
      max: '2026-10-25',
    });
  });

  it('a final de año cruza al año anterior', () => {
    expect(trainingDateRange(at('2027-01-10T10:00:00Z'))).toEqual({
      min: '2026-12-11',
      max: '2027-01-10',
    });
  });
});
