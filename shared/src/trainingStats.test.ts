import { describe, expect, it } from 'vitest';
import {
  TRAINING_STATS_MAX_RANGE_DAYS,
  resolveTrainingStatsRange,
  trainingStatsQuerySchema,
  trainingStatsRangeIssue,
  trainingStatsResponseSchema,
} from './trainingStats.js';

const EXERCISE = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';

describe('trainingStatsQuerySchema', () => {
  it('admite una consulta vacía y todos los filtros', () => {
    expect(trainingStatsQuerySchema.safeParse({}).success).toBe(true);
    const parsed = trainingStatsQuerySchema.safeParse({
      from: '2026-10-01',
      to: '2026-10-31',
      exerciseId: EXERCISE,
      shift: 'manana',
    });
    expect(parsed.success).toBe(true);
  });

  it.each([
    ['fecha con formato erróneo', { from: '01/10/2026' }],
    ['fecha inexistente', { to: '2026-02-30' }],
    ['ejercicio no UUID', { exerciseId: 'abc' }],
    ['turno desconocido', { shift: 'madrugada' }],
    ['campo desconocido', { petId: EXERCISE }],
    ['desde posterior a hasta', { from: '2026-10-31', to: '2026-10-01' }],
    ['intervalo demasiado largo', { from: '2025-10-01', to: '2026-10-31' }],
  ])('rechaza %s', (_name, query) => {
    expect(trainingStatsQuerySchema.safeParse(query).success).toBe(false);
  });

  it('el intervalo máximo (366 días con ambos extremos) es válido y un día más no', () => {
    expect(
      trainingStatsQuerySchema.safeParse({ from: '2025-10-31', to: '2026-10-31' }).success,
    ).toBe(true);
    expect(
      trainingStatsQuerySchema.safeParse({ from: '2025-10-30', to: '2026-10-31' }).success,
    ).toBe(false);
    expect(TRAINING_STATS_MAX_RANGE_DAYS).toBe(366);
  });

  it('acepta desde == hasta (un solo día)', () => {
    expect(
      trainingStatsQuerySchema.safeParse({ from: '2026-10-31', to: '2026-10-31' }).success,
    ).toBe(true);
  });
});

describe('resolveTrainingStatsRange / trainingStatsRangeIssue', () => {
  // 2026-11-04 12:00 UTC es ese mismo día en Madrid.
  const NOW = new Date('2026-11-04T12:00:00Z');

  it('por defecto: hoy (Madrid) y 30 días atrás', () => {
    expect(resolveTrainingStatsRange({}, NOW)).toEqual({ from: '2026-10-05', to: '2026-11-04' });
  });

  it('«hoy» es el de Madrid, no el de UTC', () => {
    // 23:30 UTC del 3 de noviembre ya es el 4 en Madrid (UTC+1).
    const late = new Date('2026-11-03T23:30:00Z');
    expect(resolveTrainingStatsRange({}, late).to).toBe('2026-11-04');
  });

  it('completa solo la fecha que falta', () => {
    expect(resolveTrainingStatsRange({ from: '2026-09-01' }, NOW)).toEqual({
      from: '2026-09-01',
      to: '2026-11-04',
    });
    expect(resolveTrainingStatsRange({ to: '2026-09-30' }, NOW)).toEqual({
      from: '2026-08-31',
      to: '2026-09-30',
    });
  });

  it('detecta un intervalo invertido o demasiado largo; null si es válido', () => {
    expect(trainingStatsRangeIssue({ from: '2026-11-05', to: '2026-11-04' })).toMatch(/posterior/);
    expect(trainingStatsRangeIssue({ from: '2020-01-01', to: '2026-11-04' })).toMatch(/366/);
    expect(trainingStatsRangeIssue({ from: '2026-11-04', to: '2026-11-04' })).toBeNull();
  });
});

describe('trainingStatsResponseSchema', () => {
  const stats = {
    from: '2026-10-05',
    to: '2026-11-04',
    series: [{ date: '2026-10-30', averageScore: 3.5, scoreCount: 2 }],
    weeks: [{ weekStart: '2026-10-26', activeDays: 1, scoreCount: 2, averageScore: 3.5 }],
  };

  it('acepta una respuesta válida y listas vacías', () => {
    expect(trainingStatsResponseSchema.safeParse({ stats }).success).toBe(true);
    expect(
      trainingStatsResponseSchema.safeParse({ stats: { ...stats, series: [], weeks: [] } }).success,
    ).toBe(true);
  });

  it('acepta una media de 0 (puntuación real) pero no fuera de 0 a 4 ni puntos sin puntuaciones', () => {
    const point = (p: object) => ({ stats: { ...stats, series: [p] } });
    expect(
      trainingStatsResponseSchema.safeParse(
        point({ date: '2026-10-30', averageScore: 0, scoreCount: 1 }),
      ).success,
    ).toBe(true);
    expect(
      trainingStatsResponseSchema.safeParse(
        point({ date: '2026-10-30', averageScore: 4.1, scoreCount: 1 }),
      ).success,
    ).toBe(false);
    expect(
      trainingStatsResponseSchema.safeParse(
        point({ date: '2026-10-30', averageScore: 0, scoreCount: 0 }),
      ).success,
    ).toBe(false);
  });

  it('rechaza campos desconocidos', () => {
    expect(
      trainingStatsResponseSchema.safeParse({ stats: { ...stats, userId: 'x' } }).success,
    ).toBe(false);
  });
});
