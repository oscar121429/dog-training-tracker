import { describe, expect, it } from 'vitest';
import type { Exercise } from './exercises.js';
import { TRAINING_SHIFTS, TRAINING_SHIFT_LABELS, trainingShiftSchema } from './trainingShifts.js';
import {
  MAX_PLAN_EXERCISES,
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
  ...overrides,
});
const planInput = (overrides: Record<string, unknown> = {}) => ({
  exerciseIds: [] as string[],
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
  const fourShifts = (enabled: Partial<Record<string, boolean>> = {}) =>
    TRAINING_SHIFTS.map((shift) => shiftInput(shift, { enabled: enabled[shift] ?? true }));

  it('acepta un plan vacío con los cuatro turnos', () => {
    expect(parsePlan(planInput()).success).toBe(true);
  });

  it('el contrato es { exerciseIds, shifts: [{ shift, enabled }] }', () => {
    const result = parsePlan({
      exerciseIds: ids(3),
      shifts: fourShifts({ noche: false }),
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      exerciseIds: ids(3),
      shifts: [
        { shift: 'casa', enabled: true },
        { shift: 'manana', enabled: true },
        { shift: 'tarde', enabled: true },
        { shift: 'noche', enabled: false },
      ],
    });
  });

  it('los cuatro estados de activación son independientes', () => {
    for (const shift of TRAINING_SHIFTS) {
      const only = parsePlan(
        planInput({
          exerciseIds: ids(2),
          shifts: TRAINING_SHIFTS.map((s) => shiftInput(s, { enabled: s === shift })),
        }),
      );
      expect(only.success).toBe(true);
      expect(only.data?.shifts.filter((s) => s.enabled).map((s) => s.shift)).toEqual([shift]);
    }
  });

  it('acepta todos los turnos desactivados y el plan se conserva', () => {
    const result = parsePlan(
      planInput({
        exerciseIds: ids(3),
        shifts: TRAINING_SHIFTS.map((s) => shiftInput(s, { enabled: false })),
      }),
    );
    expect(result.success).toBe(true);
    expect(result.data?.exerciseIds).toEqual(ids(3));
  });

  it('el límite es de 30 ejercicios EN TOTAL: 30 sí, 31 no', () => {
    expect(MAX_PLAN_EXERCISES).toBe(30);
    expect(parsePlan(planInput({ exerciseIds: ids(0) })).success).toBe(true);
    expect(parsePlan(planInput({ exerciseIds: ids(30) })).success).toBe(true);
    const over = parsePlan(planInput({ exerciseIds: ids(31) }));
    expect(over.success).toBe(false);
    expect(messages(over)).toEqual(['El plan admite como máximo 30 ejercicios']);
  });

  it('el máximo no se multiplica por cuatro: 60 o 120 ejercicios se rechazan', () => {
    expect(parsePlan(planInput({ exerciseIds: ids(120) })).success).toBe(false);
    expect(parsePlan(planInput({ exerciseIds: ids(60) })).success).toBe(false);
  });

  it('el exceso de ejercicios se informa solo en exerciseIds (para distinguirlo del resto de errores)', () => {
    const over = parsePlan(planInput({ exerciseIds: ids(31) }));
    expect(over.success).toBe(false);
    if (!over.success) {
      expect(over.error.issues).toHaveLength(1);
      expect(over.error.issues[0]).toMatchObject({
        code: 'too_big',
        origin: 'array',
        path: ['exerciseIds'],
        maximum: MAX_PLAN_EXERCISES,
      });
    }
  });

  it('rechaza un ejercicio repetido en el plan', () => {
    const repeated = parsePlan(planInput({ exerciseIds: [uuid(1), uuid(2), uuid(1)] }));
    expect(repeated.success).toBe(false);
    expect(messages(repeated)).toEqual(['Un ejercicio no puede repetirse en el plan']);
  });

  it('conserva el orden común de los ejercicios', () => {
    const order = [uuid(5), uuid(2), uuid(9), uuid(1)];
    expect(parsePlan(planInput({ exerciseIds: order })).data?.exerciseIds).toEqual(order);
  });

  it('exige los cuatro turnos exactamente una vez y los devuelve en orden fijo', () => {
    const msg = 'El plan debe incluir los cuatro turnos, sin repetirlos';
    expect(messages(parsePlan({ exerciseIds: [], shifts: [] }))).toEqual([msg]);
    expect(messages(parsePlan({ exerciseIds: [], shifts: [shiftInput('casa')] }))).toEqual([msg]);
    expect(
      messages(
        parsePlan({
          exerciseIds: [],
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
        exerciseIds: [],
        shifts: [...fourShifts(), shiftInput('casa')],
      }).success,
    ).toBe(false);

    const shuffled = parsePlan({
      exerciseIds: [],
      shifts: ['noche', 'casa', 'tarde', 'manana'].map((shift) => shiftInput(shift)),
    });
    expect(shuffled.data?.shifts.map((s) => s.shift)).toEqual([...TRAINING_SHIFTS]);
  });

  it('exige exerciseIds y shifts', () => {
    expect(parsePlan({ shifts: fourShifts() }).success).toBe(false);
    expect(parsePlan({ exerciseIds: [] }).success).toBe(false);
    expect(parsePlan({ exerciseIds: undefined, shifts: fourShifts() }).success).toBe(false);
  });

  it('rechaza el formato anterior (lista de ejercicios por turno)', () => {
    const legacy = {
      shifts: TRAINING_SHIFTS.map((shift) => ({ shift, enabled: true, exerciseIds: ids(2) })),
    };
    expect(parsePlan(legacy).success).toBe(false);
    expect(parsePlan({ ...planInput(), shifts: legacy.shifts }).success).toBe(false);
  });

  it('rechaza turnos desconocidos, tipos incorrectos y campos desconocidos', () => {
    const bad = (shift: Record<string, unknown>) =>
      parsePlan(
        planInput({
          shifts: [shift, shiftInput('manana'), shiftInput('tarde'), shiftInput('noche')],
        }),
      ).success;
    expect(bad(shiftInput('madrugada'))).toBe(false);
    expect(bad(shiftInput('casa', { enabled: 'true' }))).toBe(false);
    expect(bad(shiftInput('casa', { enabled: undefined }))).toBe(false);
    expect(bad(shiftInput('casa', { exerciseIds: [] }))).toBe(false);
    expect(bad(shiftInput('casa', { userId: uuid(7) }))).toBe(false);
    expect(parsePlan(planInput({ exerciseIds: 'abc' })).success).toBe(false);
    expect(parsePlan(planInput({ exerciseIds: ['no-uuid'] })).success).toBe(false);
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
  const shiftOf = (shift: string, enabled = true) => ({ shift, enabled });
  const fourShifts = (disabled: string[] = []) =>
    TRAINING_SHIFTS.map((shift) => shiftOf(shift, !disabled.includes(shift)));
  const plan = (items: unknown[] = [], shifts: unknown[] = fourShifts()) => ({
    plan: { shifts, items },
  });
  const parse = (value: unknown) => trainingPlanResponseSchema.safeParse(value);

  it('acepta los cuatro turnos en orden, activos o no, con los ejercicios comunes', () => {
    expect(parse(plan([item(1, 0), item(2, 1)], fourShifts(['noche']))).success).toBe(true);
    expect(parse(plan([], fourShifts())).success).toBe(true);
  });

  it('un turno desactivado no quita ejercicios: el plan es el mismo con cualquier combinación', () => {
    const items = [item(1, 0), item(2, 1), item(3, 2)];
    for (const disabled of [[], ['casa'], ['manana', 'tarde'], [...TRAINING_SHIFTS]]) {
      const result = parse(plan(items, fourShifts(disabled)));
      expect(result.success).toBe(true);
      expect(result.data?.plan.items).toHaveLength(3);
    }
  });

  it('rechaza turnos incompletos o desordenados', () => {
    expect(parse(plan([], [])).success).toBe(false);
    expect(parse(plan([], fourShifts().slice(0, 3))).success).toBe(false);
    expect(parse(plan([], [...fourShifts()].reverse())).success).toBe(false);
  });

  it('los turnos de la respuesta solo llevan su estado: sin ejercicios por turno', () => {
    expect(
      parse(
        plan(
          [],
          TRAINING_SHIFTS.map((shift) => ({ shift, enabled: true, items: [] })),
        ),
      ).success,
    ).toBe(false);
  });

  it('las posiciones van de 0 a 29, son crecientes y no admiten decimales ni negativos', () => {
    expect(parse(plan([item(1, 0), item(2, 29)])).success).toBe(true);
    expect(parse(plan([item(1, 30)])).success).toBe(false);
    expect(parse(plan([item(1, -1)])).success).toBe(false);
    expect(parse(plan([item(1, 1.5)])).success).toBe(false);
    expect(parse(plan([item(1, 2), item(2, 1)])).success).toBe(false);
    expect(parse(plan([item(1, 1), item(2, 1)])).success).toBe(false);
  });

  it('admite 30 ejercicios, no 31, y no admite un ejercicio repetido', () => {
    const thirty = Array.from({ length: 30 }, (_, i) => item(i + 1, i));
    expect(parse(plan(thirty)).success).toBe(true);
    const thirtyOne = Array.from({ length: 31 }, (_, i) => item(i + 1, Math.min(i, 29)));
    expect(parse(plan(thirtyOne)).success).toBe(false);
    expect(parse(plan([item(1, 0), item(1, 1)])).success).toBe(false);
  });

  it('rechaza el formato anterior (items dentro de cada turno)', () => {
    const legacy = TRAINING_SHIFTS.map((shift) => ({ shift, enabled: true, items: [item(1, 0)] }));
    expect(parse({ plan: { shifts: legacy } }).success).toBe(false);
  });

  it('exige items y no expone el propietario', () => {
    expect(parse({ plan: { shifts: fourShifts() } }).success).toBe(false);
    expect(parse({ plan: { shifts: fourShifts(), items: [], userId: uuid(7) } }).success).toBe(
      false,
    );
    expect(
      parse({ plan: { shifts: fourShifts(), items: [{ ...item(1, 0), userId: uuid(7) }] } })
        .success,
    ).toBe(false);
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
