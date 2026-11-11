import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STATS_PERIOD,
  STATS_PERIODS,
  daysBetween,
  formatAverage,
  formatShortDate,
  formatWeekRange,
  statsRangeFor,
  summarizeStats,
  type StatsPeriod,
} from './statsFormat';

describe('periodos', () => {
  it('el inicial son los últimos 30 días y el máximo cabe en los 366 días de la API', () => {
    expect(DEFAULT_STATS_PERIOD.value).toBe('30');
    const NOW = new Date('2026-11-04T12:00:00Z');
    expect(statsRangeFor(DEFAULT_STATS_PERIOD, NOW)).toEqual({
      from: '2026-10-05',
      to: '2026-11-04',
    });
    for (const period of STATS_PERIODS) {
      const { from, to } = statsRangeFor(period, NOW);
      expect(daysBetween(from, to) + 1).toBeLessThanOrEqual(366);
    }
    const longest = STATS_PERIODS[STATS_PERIODS.length - 1] as StatsPeriod;
    const { from, to } = statsRangeFor(longest, NOW);
    expect(daysBetween(from, to) + 1).toBe(366);
  });

  it('«hoy» es el de Madrid, no el de UTC', () => {
    expect(statsRangeFor(DEFAULT_STATS_PERIOD, new Date('2026-11-03T23:30:00Z')).to).toBe(
      '2026-11-04',
    );
  });
});

describe('formato', () => {
  it('daysBetween cuenta días de calendario, también en el cambio de hora', () => {
    expect(daysBetween('2026-10-26', '2026-11-04')).toBe(9);
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
    expect(daysBetween('2026-11-04', '2026-11-04')).toBe(0);
  });

  it('formatShortDate no desplaza el día y admite año', () => {
    expect(formatShortDate('2026-10-26')).toBe('26 oct');
    expect(formatShortDate('2026-01-01', true)).toBe('1 ene 2026');
  });

  it('formatAverage usa coma decimal y hasta dos decimales', () => {
    expect(formatAverage(2.33)).toBe('2,33');
    expect(formatAverage(4)).toBe('4');
    expect(formatAverage(0)).toBe('0');
    expect(formatAverage(2.5)).toBe('2,5');
  });

  it('formatWeekRange muestra de lunes a domingo', () => {
    expect(formatWeekRange('2026-10-26')).toBe('26 oct – 1 nov');
  });
});

describe('summarizeStats', () => {
  it('suma puntuaciones y días, y pondera la media por el número de puntuaciones de cada día', () => {
    const summary = summarizeStats({
      series: [
        { date: '2026-10-28', averageScore: 0, scoreCount: 1 },
        { date: '2026-10-29', averageScore: 2, scoreCount: 3 },
        { date: '2026-11-02', averageScore: 4, scoreCount: 2 },
      ],
    });
    expect(summary).toEqual({ scores: 6, days: 3, average: 2.33 });
  });

  it('un 0 real cuenta en la media', () => {
    expect(
      summarizeStats({ series: [{ date: '2026-11-02', averageScore: 0, scoreCount: 2 }] }),
    ).toEqual({ scores: 2, days: 1, average: 0 });
  });

  it('sin datos no hay media (nunca un 0 inventado)', () => {
    expect(summarizeStats({ series: [] })).toEqual({ scores: 0, days: 0, average: null });
  });
});
