import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TRAINING_LOG_NOTES_MAX_LENGTH,
  TRAINING_SCORES,
  TRAINING_SCORE_DESCRIPTIONS,
  trainingDateIssue,
  trainingLogEditSchema,
  trainingLogInputSchema,
  trainingLogListQuerySchema,
  trainingLogListResponseSchema,
  trainingLogSchema,
} from './trainingLogs.js';

const PET_ID = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const LEVEL_ID = '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';

// Reloj fijo: 29 de octubre de 2026, 11:00 en Madrid. Intervalo permitido: 2026-09-29 a 2026-10-29.
const NOW = new Date('2026-10-29T10:00:00Z');

const valid = (overrides: Record<string, unknown> = {}) => ({
  petId: PET_ID,
  levelId: LEVEL_ID,
  trainedOn: '2026-10-29',
  score: 3,
  notes: 'Muy bien',
  ...overrides,
});
const parse = (input: unknown) => trainingLogInputSchema.safeParse(input);
const messages = (input: unknown): string[] => {
  const result = parse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('trainingLogInputSchema: puntuación', () => {
  it.each(TRAINING_SCORES)('acepta la puntuación %i', (score) => {
    expect(parse(valid({ score })).success).toBe(true);
  });

  it.each([-1, 5, 2.5, 0.1, Number.NaN, Infinity])('rechaza %s', (score) => {
    expect(messages(valid({ score }))).toEqual([
      'La puntuación debe ser un número entero de 0 a 4',
    ]);
  });

  it.each(['3', null, undefined, true, [], {}])('rechaza el tipo incorrecto %j', (score) => {
    expect(parse(valid({ score })).success).toBe(false);
  });

  it('describe las cinco puntuaciones', () => {
    expect(Object.keys(TRAINING_SCORE_DESCRIPTIONS)).toEqual(['0', '1', '2', '3', '4']);
    expect(TRAINING_SCORE_DESCRIPTIONS[0]).toBe('No lo consigue, incluso con ayuda');
    expect(TRAINING_SCORE_DESCRIPTIONS[4]).toBe('Cumple el criterio de éxito del nivel');
  });
});

describe('trainingLogInputSchema: observaciones', () => {
  it('son opcionales: ausentes, vacías o nulas equivalen a null', () => {
    for (const notes of [undefined, null, '', '   ']) {
      expect(parse(valid({ notes }))).toMatchObject({ success: true, data: { notes: null } });
    }
  });

  it('se recortan y admiten hasta 1.000 caracteres', () => {
    expect(parse(valid({ notes: '  Hola  ' }))).toMatchObject({ data: { notes: 'Hola' } });
    expect(parse(valid({ notes: 'a'.repeat(TRAINING_LOG_NOTES_MAX_LENGTH) })).success).toBe(true);
  });

  it('rechazan más de 1.000 caracteres', () => {
    expect(messages(valid({ notes: 'a'.repeat(TRAINING_LOG_NOTES_MAX_LENGTH + 1) }))).toEqual([
      'Las observaciones no pueden superar los 1000 caracteres',
    ]);
  });
});

describe('trainingLogInputSchema: fecha', () => {
  it('acepta hoy y el límite de hace 30 días, ambos incluidos', () => {
    expect(parse(valid({ trainedOn: '2026-10-29' })).success).toBe(true);
    expect(parse(valid({ trainedOn: '2026-09-29' })).success).toBe(true);
  });

  it('rechaza el día posterior a hoy y el anterior al límite', () => {
    expect(messages(valid({ trainedOn: '2026-10-30' }))).toEqual(['La fecha no puede ser futura']);
    expect(messages(valid({ trainedOn: '2026-09-28' }))).toEqual([
      'La fecha no puede ser anterior a 30 días',
    ]);
  });

  it.each(['2026-02-30', '2026-13-01', '29/10/2026', '2026-1-5', '', 'hoy'])(
    'rechaza la fecha inválida %j',
    (trainedOn) => {
      expect(messages(valid({ trainedOn }))).toEqual(['La fecha no es válida']);
    },
  );

  it.each([20261029, null, undefined])('rechaza el tipo incorrecto %j', (trainedOn) => {
    expect(parse(valid({ trainedOn })).success).toBe(false);
  });

  it('usa el día de Madrid, no el de UTC (00:30 del 29 en Madrid = 23:30 UTC del 28)', () => {
    vi.setSystemTime(new Date('2026-10-28T23:30:00Z'));
    expect(parse(valid({ trainedOn: '2026-10-29' })).success).toBe(true);
    expect(parse(valid({ trainedOn: '2026-10-30' })).success).toBe(false);
    expect(parse(valid({ trainedOn: '2026-09-29' })).success).toBe(true);
    expect(parse(valid({ trainedOn: '2026-09-28' })).success).toBe(false);
  });

  it('el intervalo es correcto el día del cambio a horario de verano', () => {
    vi.setSystemTime(new Date('2026-03-29T10:00:00Z'));
    expect(parse(valid({ trainedOn: '2026-03-29' })).success).toBe(true);
    expect(parse(valid({ trainedOn: '2026-02-27' })).success).toBe(true);
    expect(parse(valid({ trainedOn: '2026-02-26' })).success).toBe(false);
    expect(parse(valid({ trainedOn: '2026-03-30' })).success).toBe(false);
  });

  it('el intervalo es correcto el día del cambio a horario de invierno', () => {
    vi.setSystemTime(new Date('2026-10-25T23:30:00Z'));
    // 00:30 del 26 en Madrid.
    expect(parse(valid({ trainedOn: '2026-10-26' })).success).toBe(true);
    expect(parse(valid({ trainedOn: '2026-09-26' })).success).toBe(true);
    expect(parse(valid({ trainedOn: '2026-09-25' })).success).toBe(false);
    expect(parse(valid({ trainedOn: '2026-10-27' })).success).toBe(false);
  });
});

describe('trainingDateIssue', () => {
  it('devuelve null dentro del intervalo y el motivo fuera de él', () => {
    expect(trainingDateIssue('2026-10-29')).toBeNull();
    expect(trainingDateIssue('2026-09-29')).toBeNull();
    expect(trainingDateIssue('2026-10-30')).toBe('La fecha no puede ser futura');
    expect(trainingDateIssue('2026-09-28')).toBe('La fecha no puede ser anterior a 30 días');
    expect(trainingDateIssue('2026-02-30')).toBe('La fecha no es válida');
    expect(trainingDateIssue('hoy')).toBe('La fecha no es válida');
  });
});

describe('trainingLogEditSchema: la fecha solo se valida por formato', () => {
  const parseEdit = (input: unknown) => trainingLogEditSchema.safeParse(input);

  it('acepta una fecha anterior a 30 días (el intervalo se exige en el servidor solo si cambia)', () => {
    expect(parseEdit(valid({ trainedOn: '2020-01-01' })).success).toBe(true);
    expect(parseEdit(valid({ trainedOn: '2026-10-29' })).success).toBe(true);
  });

  it('sigue rechazando formatos y fechas inexistentes, y el resto de reglas', () => {
    for (const trainedOn of ['2026-02-30', '29/10/2026', '', 'hoy', 20261029]) {
      expect(parseEdit(valid({ trainedOn })).success).toBe(false);
    }
    expect(parseEdit(valid({ score: 5 })).success).toBe(false);
    expect(parseEdit(valid({ notes: 'a'.repeat(1001) })).success).toBe(false);
    expect(parseEdit(valid({ userId: PET_ID })).success).toBe(false);
  });

  it('el esquema de alta sigue exigiendo el intervalo', () => {
    expect(parse(valid({ trainedOn: '2020-01-01' })).success).toBe(false);
  });
});

describe('trainingLogInputSchema: identificadores y campos desconocidos', () => {
  it('exige UUID de mascota y de nivel', () => {
    expect(messages(valid({ petId: 'no-uuid' }))).toEqual(['Selecciona una mascota']);
    expect(messages(valid({ levelId: '' }))).toEqual(['Selecciona un nivel']);
    expect(parse(valid({ petId: undefined })).success).toBe(false);
  });

  it('rechaza campos desconocidos (userId, exerciseId...)', () => {
    expect(parse(valid({ userId: PET_ID })).success).toBe(false);
    expect(parse(valid({ exerciseId: PET_ID })).success).toBe(false);
  });

  it('no inventa valores: sin puntuación no es válido (no se asume 0)', () => {
    expect(parse(valid({ score: undefined })).success).toBe(false);
  });
});

describe('trainingLogListQuerySchema', () => {
  const parseQuery = (query: unknown) => trainingLogListQuerySchema.safeParse(query);

  it('acepta una consulta vacía y convierte el límite a número', () => {
    expect(parseQuery({})).toMatchObject({ success: true, data: {} });
    expect(parseQuery({ limit: '25' })).toMatchObject({ success: true, data: { limit: 25 } });
  });

  it('acepta filtros válidos, incluidas fechas anteriores al intervalo de registro', () => {
    expect(
      parseQuery({ petId: PET_ID, exerciseId: LEVEL_ID, from: '2020-01-01', to: '2026-10-29' })
        .success,
    ).toBe(true);
  });

  it.each([
    { petId: 'x' },
    { exerciseId: 'x' },
    { from: '2026-02-30' },
    { to: 'ayer' },
    { limit: '0' },
    { limit: '51' },
    { limit: 'abc' },
    { limit: '-1' },
    { limit: ['1', '2'] },
    { petId: [PET_ID, PET_ID] },
    { cursor: '' },
    { cursor: 'a'.repeat(301) },
    { otra: '1' },
  ])('rechaza %j', (query) => {
    expect(parseQuery(query).success).toBe(false);
  });

  it('admite el filtro por turno solo con los cuatro valores válidos', () => {
    for (const shift of ['casa', 'manana', 'tarde', 'noche']) {
      expect(parseQuery({ shift })).toMatchObject({ success: true, data: { shift } });
    }
    for (const shift of ['madrugada', 'Casa', '', 'null', ['casa', 'tarde']]) {
      expect(parseQuery({ shift }).success).toBe(false);
    }
    // Se combina con el resto de filtros.
    expect(parseQuery({ shift: 'tarde', petId: PET_ID, limit: '10' }).success).toBe(true);
  });

  it('rechaza un rango invertido', () => {
    expect(parseQuery({ from: '2026-10-29', to: '2026-10-01' }).success).toBe(false);
    expect(parseQuery({ from: '2026-10-29', to: '2026-10-29' }).success).toBe(true);
  });
});

describe('esquemas de respuesta', () => {
  const log = {
    id: PET_ID,
    petId: PET_ID,
    petName: 'Luna',
    exerciseId: LEVEL_ID,
    exerciseName: 'Sentado',
    levelId: LEVEL_ID,
    difficulty: 'facil',
    shift: null,
    trainedOn: '2026-10-29',
    score: 0,
    notes: null,
    createdAt: '2026-10-29T10:00:00.000Z',
    updatedAt: '2026-10-29T10:00:00.000Z',
  };

  it('admite la puntuación 0 y no admite campos extra (como el propietario)', () => {
    expect(trainingLogSchema.safeParse(log).success).toBe(true);
    expect(trainingLogSchema.safeParse({ ...log, userId: PET_ID }).success).toBe(false);
    expect(trainingLogSchema.safeParse({ ...log, score: 5 }).success).toBe(false);
  });

  it('el turno es uno de los cuatro o null (registro sin turno)', () => {
    for (const shift of ['casa', 'manana', 'tarde', 'noche', null]) {
      expect(trainingLogSchema.safeParse({ ...log, shift }).success).toBe(true);
    }
    for (const shift of ['madrugada', 'Casa', '', 0, undefined]) {
      expect(trainingLogSchema.safeParse({ ...log, shift }).success).toBe(false);
    }
  });

  it('la respuesta siempre incluye el campo shift (un registro sin él no es válido)', () => {
    const withoutShift: Record<string, unknown> = { ...log };
    delete withoutShift.shift;
    expect(trainingLogSchema.safeParse(withoutShift).success).toBe(false);
  });

  it('la lista lleva el cursor siguiente o null', () => {
    expect(
      trainingLogListResponseSchema.safeParse({ trainingLogs: [log], nextCursor: null }).success,
    ).toBe(true);
    expect(
      trainingLogListResponseSchema.safeParse({ trainingLogs: [], nextCursor: 'abc' }).success,
    ).toBe(true);
    expect(trainingLogListResponseSchema.safeParse({ trainingLogs: [] }).success).toBe(false);
  });
});
