import { describe, expect, it } from 'vitest';
import type { Exercise } from './exercises.js';
import { TRAINING_SHIFTS, TRAINING_SHIFT_LABELS, trainingShiftSchema } from './trainingShifts.js';
import {
  MAX_PLAN_EXERCISES_PER_SHIFT,
  legacyTrainingLogSchema,
  shiftTrainingLogSchema,
  trainingDayEntrySchema,
  trainingDayQuerySchema,
  trainingDayResponseSchema,
  trainingDayScoreInputSchema,
  trainingDayScoreParamsSchema,
  trainingDayScoreResponseSchema,
  trainingPlanInputSchema,
  trainingPlanResponseSchema,
} from './trainingPlan.js';

const uuid = (n: number): string => `${String(n).padStart(8, '0')}-2c0a-4a43-8d57-0a6f3f1d9b11`;

const EXERCISE: Exercise = {
  id: uuid(1),
  scope: 'global',
  name: 'Sentado',
  category: 'obediencia',
  description: null,
  levels: [
    { id: uuid(100), difficulty: 'facil', instructions: 'i', successCriteria: 'c' },
    { id: uuid(101), difficulty: 'intermedio', instructions: 'i', successCriteria: 'c' },
  ],
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
};
const exercise = (n: number): Exercise => ({ ...EXERCISE, id: uuid(n), name: `Ejercicio ${n}` });

const LOG = {
  id: uuid(900),
  petId: uuid(800),
  petName: 'Luna',
  exerciseId: EXERCISE.id,
  exerciseName: 'Sentado',
  levelId: uuid(100),
  difficulty: 'facil',
  trainedOn: '2026-10-29',
  score: 3,
  notes: null,
  createdAt: '2026-10-29T10:00:00.000Z',
  updatedAt: '2026-10-29T10:00:00.000Z',
};

const shiftInput = (shift: string, overrides: Record<string, unknown> = {}) => ({
  shift,
  enabled: true,
  exerciseIds: [],
  ...overrides,
});
const planInput = (overrides: Record<string, unknown> = {}) => ({
  shifts: TRAINING_SHIFTS.map((shift) => shiftInput(shift)),
  ...overrides,
});
const ids = (count: number) => Array.from({ length: count }, (_, i) => uuid(i + 1));

const parsePlan = (input: unknown) => trainingPlanInputSchema.safeParse(input);
const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.success ? [] : (result.error?.issues.map((issue) => issue.message) ?? []);

describe('turnos', () => {
  it('son cuatro, en el orden de presentación, con su etiqueta', () => {
    expect([...TRAINING_SHIFTS]).toEqual(['casa', 'manana', 'tarde', 'noche']);
    expect(TRAINING_SHIFTS.map((shift) => TRAINING_SHIFT_LABELS[shift])).toEqual([
      'Casa',
      'Mañana',
      'Tarde',
      'Noche',
    ]);
  });

  it('el esquema acepta los cuatro y rechaza cualquier otro valor', () => {
    for (const shift of TRAINING_SHIFTS)
      expect(trainingShiftSchema.safeParse(shift).success).toBe(true);
    for (const bad of ['Casa', 'mañana', 'madrugada', '', null, undefined, 1]) {
      expect(trainingShiftSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('trainingPlanInputSchema (reemplazo del plan)', () => {
  it('acepta los cuatro turnos vacíos', () => {
    expect(parsePlan(planInput()).success).toBe(true);
  });

  it('acepta un turno desactivado con ejercicios (se conservan)', () => {
    const result = parsePlan(
      planInput({
        shifts: [
          shiftInput('casa', { enabled: false, exerciseIds: ids(3) }),
          shiftInput('manana'),
          shiftInput('tarde'),
          shiftInput('noche'),
        ],
      }),
    );
    expect(result.success).toBe(true);
    expect(result.data?.shifts[0]).toMatchObject({ shift: 'casa', enabled: false });
    expect(result.data?.shifts[0]?.exerciseIds).toEqual(ids(3));
  });

  it('el límite es de 30 ejercicios por turno: 30 sí, 31 no', () => {
    const withCount = (count: number) =>
      planInput({
        shifts: [
          shiftInput('casa', { exerciseIds: ids(count) }),
          shiftInput('manana'),
          shiftInput('tarde'),
          shiftInput('noche'),
        ],
      });
    expect(MAX_PLAN_EXERCISES_PER_SHIFT).toBe(30);
    expect(parsePlan(withCount(0)).success).toBe(true);
    expect(parsePlan(withCount(30)).success).toBe(true);
    const over = parsePlan(withCount(31));
    expect(over.success).toBe(false);
    expect(messages(over)).toEqual(['Un turno admite como máximo 30 ejercicios']);
  });

  it('el máximo se aplica a cada turno por separado', () => {
    const full = ids(30);
    const result = parsePlan(
      planInput({
        shifts: TRAINING_SHIFTS.map((shift) => shiftInput(shift, { exerciseIds: full })),
      }),
    );
    expect(result.success).toBe(true);
  });

  it('rechaza un ejercicio repetido en el mismo turno, pero lo admite en turnos distintos', () => {
    const repeated = parsePlan(
      planInput({
        shifts: [
          shiftInput('casa', { exerciseIds: [uuid(1), uuid(2), uuid(1)] }),
          shiftInput('manana'),
          shiftInput('tarde'),
          shiftInput('noche'),
        ],
      }),
    );
    expect(repeated.success).toBe(false);
    expect(messages(repeated)).toEqual(['Un ejercicio no puede repetirse en el mismo turno']);

    const acrossShifts = parsePlan(
      planInput({
        shifts: [
          shiftInput('casa', { exerciseIds: [uuid(1)] }),
          shiftInput('manana', { exerciseIds: [uuid(1)] }),
          shiftInput('tarde', { exerciseIds: [uuid(1)] }),
          shiftInput('noche', { exerciseIds: [uuid(1)] }),
        ],
      }),
    );
    expect(acrossShifts.success).toBe(true);
  });

  it('conserva el orden de los ejercicios dentro del turno', () => {
    const order = [uuid(5), uuid(2), uuid(9), uuid(1)];
    const result = parsePlan(
      planInput({
        shifts: [
          shiftInput('casa', { exerciseIds: order }),
          shiftInput('manana'),
          shiftInput('tarde'),
          shiftInput('noche'),
        ],
      }),
    );
    expect(result.data?.shifts[0]?.exerciseIds).toEqual(order);
  });

  it('exige los cuatro turnos exactamente una vez y los devuelve en orden fijo', () => {
    const msg = 'El plan debe incluir los cuatro turnos, sin repetirlos';
    expect(messages(parsePlan({ shifts: [] }))).toEqual([msg]);
    expect(messages(parsePlan({ shifts: [shiftInput('casa')] }))).toEqual([msg]);
    expect(
      messages(
        parsePlan({
          shifts: [
            shiftInput('casa'),
            shiftInput('casa'),
            shiftInput('tarde'),
            shiftInput('noche'),
          ],
        }),
      ),
    ).toEqual([msg]);
    expect(
      parsePlan({
        shifts: [...TRAINING_SHIFTS.map((shift) => shiftInput(shift)), shiftInput('casa')],
      }).success,
    ).toBe(false);

    const shuffled = parsePlan({
      shifts: ['noche', 'casa', 'tarde', 'manana'].map((shift) => shiftInput(shift)),
    });
    expect(shuffled.data?.shifts.map((s) => s.shift)).toEqual([...TRAINING_SHIFTS]);
  });

  it('rechaza turnos desconocidos, tipos incorrectos y campos desconocidos', () => {
    const bad = (shift: Record<string, unknown>) =>
      parsePlan({ shifts: [shift, shiftInput('manana'), shiftInput('tarde'), shiftInput('noche')] })
        .success;
    expect(bad(shiftInput('madrugada'))).toBe(false);
    expect(bad(shiftInput('casa', { enabled: 'true' }))).toBe(false);
    expect(bad(shiftInput('casa', { enabled: undefined }))).toBe(false);
    expect(bad(shiftInput('casa', { exerciseIds: 'abc' }))).toBe(false);
    expect(bad(shiftInput('casa', { exerciseIds: ['no-uuid'] }))).toBe(false);
    expect(bad(shiftInput('casa', { userId: uuid(7) }))).toBe(false);
    expect(bad(shiftInput('casa', { exerciseIds: undefined }))).toBe(false);
    expect(parsePlan(planInput({ userId: uuid(7) })).success).toBe(false);
    expect(parsePlan(null).success).toBe(false);
    expect(parsePlan({}).success).toBe(false);
  });
});

describe('trainingPlanResponseSchema (plan de una mascota)', () => {
  const item = (n: number, position: number) => ({
    id: uuid(500 + n),
    position,
    exercise: exercise(n),
  });
  const response = (shifts: unknown) => ({ plan: { shifts } });
  const shiftOf = (shift: string, items: unknown[] = [], enabled = true) => ({
    shift,
    enabled,
    items,
  });
  const fourShifts = (overrides: Record<string, unknown> = {}) =>
    TRAINING_SHIFTS.map((shift) => (overrides[shift] ?? shiftOf(shift)) as object);
  const parse = (value: unknown) => trainingPlanResponseSchema.safeParse(value);

  it('acepta los cuatro turnos en orden, activos o no, con sus ejercicios', () => {
    expect(
      parse(
        response(
          fourShifts({
            casa: shiftOf('casa', [item(1, 0), item(2, 1)], false),
            noche: shiftOf('noche', [item(1, 0)]),
          }),
        ),
      ).success,
    ).toBe(true);
  });

  it('rechaza turnos incompletos o desordenados', () => {
    expect(parse(response([])).success).toBe(false);
    expect(parse(response(fourShifts().slice(0, 3))).success).toBe(false);
    expect(parse(response([...fourShifts()].reverse())).success).toBe(false);
  });

  it('las posiciones van de 0 a 29, son crecientes y no admiten decimales ni negativos', () => {
    const withItems = (items: unknown[]) =>
      parse(response(fourShifts({ casa: shiftOf('casa', items) })));
    expect(withItems([item(1, 0), item(2, 29)]).success).toBe(true);
    expect(withItems([item(1, 30)]).success).toBe(false);
    expect(withItems([item(1, -1)]).success).toBe(false);
    expect(withItems([item(1, 1.5)]).success).toBe(false);
    expect(withItems([item(1, 2), item(2, 1)]).success).toBe(false);
    expect(withItems([item(1, 1), item(2, 1)]).success).toBe(false);
  });

  it('no admite un ejercicio repetido en un turno ni más de 30 elementos', () => {
    expect(
      parse(response(fourShifts({ casa: shiftOf('casa', [item(1, 0), item(1, 1)]) }))).success,
    ).toBe(false);
    const thirtyOne = Array.from({ length: 31 }, (_, i) => item(i + 1, Math.min(i, 29)));
    expect(parse(response(fourShifts({ casa: shiftOf('casa', thirtyOne) }))).success).toBe(false);
  });

  it('no expone el propietario', () => {
    expect(parse({ plan: { shifts: fourShifts(), userId: uuid(7) } }).success).toBe(false);
  });
});

describe('registros con y sin turno', () => {
  it('un registro con turno exige uno de los cuatro; el heredado exige null', () => {
    for (const shift of TRAINING_SHIFTS) {
      expect(shiftTrainingLogSchema.safeParse({ ...LOG, shift }).success).toBe(true);
    }
    expect(shiftTrainingLogSchema.safeParse({ ...LOG, shift: null }).success).toBe(false);
    expect(shiftTrainingLogSchema.safeParse({ ...LOG, shift: 'madrugada' }).success).toBe(false);
    expect(shiftTrainingLogSchema.safeParse(LOG).success).toBe(false);

    expect(legacyTrainingLogSchema.safeParse({ ...LOG, shift: null }).success).toBe(true);
    // Un registro heredado no se convierte en un turno concreto.
    for (const shift of TRAINING_SHIFTS) {
      expect(legacyTrainingLogSchema.safeParse({ ...LOG, shift }).success).toBe(false);
    }
  });

  it('la puntuación 0 es un registro válido y distinto de «sin puntuar»', () => {
    expect(shiftTrainingLogSchema.safeParse({ ...LOG, score: 0, shift: 'casa' }).success).toBe(
      true,
    );
    expect(shiftTrainingLogSchema.safeParse({ ...LOG, score: null, shift: 'casa' }).success).toBe(
      false,
    );
  });

  it('no admite campos de más (propietario)', () => {
    expect(
      shiftTrainingLogSchema.safeParse({ ...LOG, shift: 'casa', userId: uuid(7) }).success,
    ).toBe(false);
  });
});

describe('trainingDayResponseSchema (vista diaria)', () => {
  const pending = (n = 1) => ({
    exercise: exercise(n),
    planned: true,
    suggestedLevelId: null,
    log: null,
  });
  const shiftOf = (shift: string, entries: unknown[] = [], enabled = true) => ({
    shift,
    enabled,
    entries,
  });
  const day = (overrides: Record<string, unknown> = {}) => ({
    day: {
      date: '2026-10-29',
      shifts: TRAINING_SHIFTS.map((shift) => shiftOf(shift)),
      legacyLogs: [],
      ...overrides,
    },
  });
  const parse = (value: unknown) => trainingDayResponseSchema.safeParse(value);
  const withShift = (shift: string, entries: unknown[], enabled = true) =>
    day({
      shifts: TRAINING_SHIFTS.map((s) => (s === shift ? shiftOf(s, entries, enabled) : shiftOf(s))),
    });

  it('acepta un día sin ninguna puntuación: todo pendiente, sin ceros inventados', () => {
    const result = parse(withShift('casa', [pending(1), pending(2)]));
    expect(result.success).toBe(true);
    expect(result.data?.day.shifts[0]?.entries.every((entry) => entry.log === null)).toBe(true);
  });

  it('acepta una puntuación (incluido el 0) y el nivel sugerido', () => {
    const entry = {
      exercise: EXERCISE,
      planned: true,
      suggestedLevelId: uuid(100),
      log: { ...LOG, score: 0, shift: 'tarde' },
    };
    expect(parse(withShift('tarde', [entry])).success).toBe(true);
  });

  it('el mismo ejercicio puede tener registros independientes en turnos distintos', () => {
    const entryIn = (shift: string, score: number) => ({
      exercise: EXERCISE,
      planned: true,
      suggestedLevelId: null,
      log: { ...LOG, id: uuid(score + 700), score, shift },
    });
    const result = parse(
      day({
        shifts: TRAINING_SHIFTS.map((shift) =>
          shift === 'tarde'
            ? shiftOf(shift, [entryIn('tarde', 4)])
            : shift === 'noche'
              ? shiftOf(shift, [entryIn('noche', 1)])
              : shiftOf(shift),
        ),
      }),
    );
    expect(result.success).toBe(true);
  });

  it('un turno desactivado se devuelve con su plan y sus registros', () => {
    expect(parse(withShift('manana', [pending(1)], false)).success).toBe(true);
  });

  it('un ejercicio fuera del plan solo aparece si tiene registro', () => {
    const retired = { exercise: EXERCISE, planned: false, suggestedLevelId: null };
    expect(trainingDayEntrySchema.safeParse({ ...retired, log: null }).success).toBe(false);
    expect(
      trainingDayEntrySchema.safeParse({ ...retired, log: { ...LOG, shift: 'casa' } }).success,
    ).toBe(true);
  });

  it('los registros de un turno deben ser de ese turno y del ejercicio de su fila', () => {
    const wrongShift = { ...pending(1), log: { ...LOG, shift: 'noche' } };
    expect(parse(withShift('casa', [wrongShift])).success).toBe(false);
    const wrongExercise = { ...pending(2), log: { ...LOG, shift: 'casa' } };
    expect(parse(withShift('casa', [wrongExercise])).success).toBe(false);
    const nullShift = { ...pending(1), log: { ...LOG, shift: null } };
    expect(parse(withShift('casa', [nullShift])).success).toBe(false);
  });

  it('no repite un ejercicio dentro de un turno', () => {
    expect(parse(withShift('casa', [pending(1), pending(1)])).success).toBe(false);
  });

  it('los registros heredados van aparte y siempre con shift null', () => {
    expect(parse(day({ legacyLogs: [{ ...LOG, shift: null }] })).success).toBe(true);
    expect(parse(day({ legacyLogs: [{ ...LOG, shift: 'casa' }] })).success).toBe(false);
    expect(parse(day({ legacyLogs: [LOG] })).success).toBe(false);
  });

  it('exige los cuatro turnos en orden y una fecha real', () => {
    expect(parse(day({ shifts: [] })).success).toBe(false);
    expect(
      parse(day({ shifts: [...TRAINING_SHIFTS].reverse().map((s) => shiftOf(s)) })).success,
    ).toBe(false);
    for (const date of ['2026-02-30', '29/10/2026', '']) {
      expect(parse(day({ date })).success).toBe(false);
    }
  });
});

describe('trainingDayQuerySchema', () => {
  it('la fecha es opcional y admite cualquier fecha real (incluso antigua)', () => {
    expect(trainingDayQuerySchema.safeParse({}).success).toBe(true);
    expect(trainingDayQuerySchema.safeParse({ date: '2020-01-01' }).success).toBe(true);
    for (const date of ['2026-02-30', 'hoy', '', ['2026-10-29', '2026-10-30']]) {
      expect(trainingDayQuerySchema.safeParse({ date }).success).toBe(false);
    }
    expect(trainingDayQuerySchema.safeParse({ date: '2026-10-29', otro: '1' }).success).toBe(false);
  });
});

describe('trainingDayScoreInputSchema (puntuar un ejercicio)', () => {
  const valid = (overrides: Record<string, unknown> = {}) => ({
    levelId: uuid(100),
    score: 3,
    notes: 'Bien',
    ...overrides,
  });
  const parse = (value: unknown) => trainingDayScoreInputSchema.safeParse(value);

  it.each([0, 1, 2, 3, 4])('acepta la puntuación %i', (score) => {
    expect(parse(valid({ score })).success).toBe(true);
  });

  it.each([-1, 5, 2.5, Number.NaN, '3', null, undefined])('rechaza la puntuación %j', (score) => {
    expect(parse(valid({ score })).success).toBe(false);
  });

  it('las observaciones son opcionales y admiten hasta 1000 caracteres', () => {
    for (const notes of [undefined, null, '', '   ']) {
      expect(parse(valid({ notes }))).toMatchObject({ success: true, data: { notes: null } });
    }
    expect(parse(valid({ notes: 'a'.repeat(1000) })).success).toBe(true);
    expect(parse(valid({ notes: 'a'.repeat(1001) })).success).toBe(false);
  });

  it('exige un nivel con formato de identificador', () => {
    expect(parse(valid({ levelId: 'no-uuid' })).success).toBe(false);
    expect(parse(valid({ levelId: undefined })).success).toBe(false);
  });

  it('el cuerpo solo lleva nivel, puntuación y observaciones: nada de mascota, fecha, turno o ejercicio', () => {
    for (const extra of [
      { petId: uuid(800) },
      { trainedOn: '2026-10-29' },
      { shift: 'casa' },
      { exerciseId: uuid(1) },
      { userId: uuid(7) },
    ]) {
      expect(parse(valid(extra)).success).toBe(false);
    }
  });

  it('una puntuación ausente no se convierte en 0', () => {
    expect(parse({ levelId: uuid(100) }).success).toBe(false);
  });
});

describe('trainingDayScoreParamsSchema', () => {
  const valid = {
    petId: uuid(800),
    date: '2026-10-29',
    shift: 'noche',
    exerciseId: uuid(1),
  };

  it('acepta una combinación válida', () => {
    expect(trainingDayScoreParamsSchema.safeParse(valid).success).toBe(true);
  });

  it('rechaza turnos, fechas e identificadores inválidos', () => {
    for (const override of [
      { shift: 'madrugada' },
      { date: '2026-02-30' },
      { date: 'ayer' },
      { petId: 'x' },
      { exerciseId: 'x' },
    ]) {
      expect(trainingDayScoreParamsSchema.safeParse({ ...valid, ...override }).success).toBe(false);
    }
  });

  it('la respuesta lleva el registro con turno', () => {
    expect(
      trainingDayScoreResponseSchema.safeParse({ trainingLog: { ...LOG, shift: 'noche' } }).success,
    ).toBe(true);
    expect(
      trainingDayScoreResponseSchema.safeParse({ trainingLog: { ...LOG, shift: null } }).success,
    ).toBe(false);
  });
});
