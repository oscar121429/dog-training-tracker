import {
  MAX_PLAN_EXERCISES,
  TRAINING_SHIFTS,
  trainingPlanInputSchema,
  type TrainingPlan,
} from '@dog-training/shared';
import { describe, expect, it } from 'vitest';
import {
  addExercise,
  canAddExercise,
  isDirty,
  moveDown,
  moveUp,
  removeExercise,
  setShiftEnabled,
  toDraft,
  toInput,
  type PlanDraft,
} from './planEdit';

const uuid = (n: number): string => `7a1f3b0e-2c0a-4a43-8d57-${String(n).padStart(12, '0')}`;
const A = uuid(1);
const B = uuid(2);
const C = uuid(3);

const makeDraft = (exerciseIds: string[], disabled: readonly string[] = []): PlanDraft => ({
  exerciseIds,
  shifts: TRAINING_SHIFTS.map((shift) => ({ shift, enabled: !disabled.includes(shift) })),
});

const makePlan = (ids: string[], disabled: readonly string[] = []): TrainingPlan => ({
  shifts: TRAINING_SHIFTS.map((shift) => ({ shift, enabled: !disabled.includes(shift) })),
  items: ids.map((id, position) => ({
    id: uuid(100 + position),
    position,
    exercise: {
      id,
      scope: 'global',
      name: `Ejercicio ${id.slice(-2)}`,
      category: 'obediencia',
      description: null,
      levels: [],
      createdAt: '2026-10-28T10:00:00.000Z',
      updatedAt: '2026-10-28T10:00:00.000Z',
    },
  })),
});

const full = (): PlanDraft =>
  makeDraft(Array.from({ length: MAX_PLAN_EXERCISES }, (_, i) => uuid(i + 1)));

describe('toDraft', () => {
  it('copia ejercicios (en orden) y los cuatro estados del plan guardado', () => {
    const draft = toDraft(makePlan([B, A], ['tarde']));
    expect(draft.exerciseIds).toEqual([B, A]);
    expect(draft.shifts.map((s) => [s.shift, s.enabled])).toEqual([
      ['casa', true],
      ['manana', true],
      ['tarde', false],
      ['noche', true],
    ]);
  });

  it('un plan vacío da un borrador vacío', () => {
    expect(toDraft(makePlan([])).exerciseIds).toEqual([]);
  });
});

describe('addExercise', () => {
  it('añade al final', () => {
    expect(addExercise(makeDraft([A, B]), C).exerciseIds).toEqual([A, B, C]);
  });

  it('añade a una lista vacía', () => {
    expect(addExercise(makeDraft([]), A).exerciseIds).toEqual([A]);
  });

  it('evita duplicados: devuelve el mismo borrador', () => {
    const draft = makeDraft([A, B]);
    expect(addExercise(draft, A)).toBe(draft);
  });

  it('admite llegar a 30 y nunca pasa de 30', () => {
    const almost = makeDraft(Array.from({ length: 29 }, (_, i) => uuid(i + 1)));
    expect(canAddExercise(almost)).toBe(true);
    const atLimit = addExercise(almost, uuid(30));
    expect(atLimit.exerciseIds).toHaveLength(MAX_PLAN_EXERCISES);
    expect(canAddExercise(atLimit)).toBe(false);

    const over = addExercise(atLimit, uuid(31));
    expect(over).toBe(atLimit);
    expect(over.exerciseIds).toHaveLength(MAX_PLAN_EXERCISES);
  });

  it('conserva los estados de los turnos', () => {
    const draft = makeDraft([A], ['casa', 'noche']);
    expect(addExercise(draft, B).shifts).toEqual(draft.shifts);
  });
});

describe('canAddExercise', () => {
  it('es verdadero con lista vacía y falso con 30', () => {
    expect(canAddExercise(makeDraft([]))).toBe(true);
    expect(canAddExercise(full())).toBe(false);
  });
});

describe('removeExercise', () => {
  it('quita el ejercicio y mantiene el orden del resto', () => {
    expect(removeExercise(makeDraft([A, B, C]), B).exerciseIds).toEqual([A, C]);
  });

  it('se puede vaciar el plan', () => {
    expect(removeExercise(makeDraft([A]), A).exerciseIds).toEqual([]);
  });

  it('un ejercicio que no está devuelve el mismo borrador', () => {
    const draft = makeDraft([A]);
    expect(removeExercise(draft, B)).toBe(draft);
  });

  it('tras quitar uno de un plan completo se puede volver a añadir', () => {
    expect(canAddExercise(removeExercise(full(), uuid(5)))).toBe(true);
  });

  it('conserva los estados de los turnos', () => {
    const draft = makeDraft([A, B], ['manana']);
    expect(removeExercise(draft, A).shifts).toEqual(draft.shifts);
  });
});

describe('moveUp y moveDown', () => {
  it('moveUp intercambia con el anterior', () => {
    expect(moveUp(makeDraft([A, B, C]), C).exerciseIds).toEqual([A, C, B]);
  });

  it('moveDown intercambia con el siguiente', () => {
    expect(moveDown(makeDraft([A, B, C]), A).exerciseIds).toEqual([B, A, C]);
  });

  it('el primero no sube y el último no baja: mismo borrador', () => {
    const draft = makeDraft([A, B, C]);
    expect(moveUp(draft, A)).toBe(draft);
    expect(moveDown(draft, C)).toBe(draft);
  });

  it('un ejercicio que no está no cambia nada', () => {
    const draft = makeDraft([A, B]);
    expect(moveUp(draft, C)).toBe(draft);
    expect(moveDown(draft, C)).toBe(draft);
  });

  it('un plan con un solo ejercicio no se mueve; uno vacío tampoco', () => {
    const one = makeDraft([A]);
    expect(moveUp(one, A)).toBe(one);
    expect(moveDown(one, A)).toBe(one);
    const empty = makeDraft([]);
    expect(moveDown(empty, A)).toBe(empty);
  });

  it('mover arriba y luego abajo restaura el orden', () => {
    const draft = makeDraft([A, B, C]);
    expect(moveDown(moveUp(draft, B), B).exerciseIds).toEqual([A, B, C]);
  });

  it('conserva los estados de los turnos', () => {
    const draft = makeDraft([A, B], ['tarde']);
    expect(moveDown(draft, A).shifts).toEqual(draft.shifts);
    expect(moveUp(draft, B).shifts).toEqual(draft.shifts);
  });
});

describe('setShiftEnabled', () => {
  it('cambia solo el turno indicado y mantiene los otros tres y su orden', () => {
    const draft = makeDraft([A, B], ['noche']);
    const next = setShiftEnabled(draft, 'manana', false);
    expect(next.shifts.map((s) => [s.shift, s.enabled])).toEqual([
      ['casa', true],
      ['manana', false],
      ['tarde', true],
      ['noche', false],
    ]);
  });

  it('activa un turno desactivado', () => {
    const next = setShiftEnabled(makeDraft([A], ['tarde']), 'tarde', true);
    expect(next.shifts.every((s) => s.enabled)).toBe(true);
  });

  it('no toca la lista de ejercicios ni su orden', () => {
    const draft = makeDraft([B, A, C]);
    expect(setShiftEnabled(draft, 'casa', false).exerciseIds).toEqual([B, A, C]);
  });

  it('sin cambio real devuelve el mismo borrador', () => {
    const draft = makeDraft([A], ['casa']);
    expect(setShiftEnabled(draft, 'casa', false)).toBe(draft);
    expect(setShiftEnabled(draft, 'noche', true)).toBe(draft);
  });

  it('un turno que no está en el borrador no lo cambia', () => {
    const draft: PlanDraft = { exerciseIds: [A], shifts: [{ shift: 'casa', enabled: true }] };
    expect(setShiftEnabled(draft, 'tarde', false)).toBe(draft);
  });

  it('es inmutable y el resultado se detecta como cambio y se envía en toInput', () => {
    const plan = makePlan([A]);
    const draft = toDraft(plan);
    const snapshot = JSON.stringify(draft);
    Object.freeze(draft.shifts);
    const next = setShiftEnabled(draft, 'tarde', false);
    expect(JSON.stringify(draft)).toBe(snapshot);
    expect(isDirty(next, plan)).toBe(true);
    expect(toInput(next).shifts.find((s) => s.shift === 'tarde')?.enabled).toBe(false);
    // Volver a activarlo deja de ser un cambio.
    expect(isDirty(setShiftEnabled(next, 'tarde', true), plan)).toBe(false);
  });
});

describe('toInput', () => {
  it('genera el contrato del PUT, válido para el esquema compartido', () => {
    const input = toInput(makeDraft([B, A], ['tarde']));
    expect(input).toEqual({
      exerciseIds: [B, A],
      shifts: [
        { shift: 'casa', enabled: true },
        { shift: 'manana', enabled: true },
        { shift: 'tarde', enabled: false },
        { shift: 'noche', enabled: true },
      ],
    });
    expect(trainingPlanInputSchema.safeParse(input).success).toBe(true);
  });

  it('un plan vacío es válido', () => {
    const input = toInput(makeDraft([]));
    expect(input.exerciseIds).toEqual([]);
    expect(trainingPlanInputSchema.safeParse(input).success).toBe(true);
  });

  it('un plan de 30 ejercicios es válido', () => {
    expect(trainingPlanInputSchema.safeParse(toInput(full())).success).toBe(true);
  });

  it('todos los turnos desactivados siguen enviándose', () => {
    const input = toInput(makeDraft([A], [...TRAINING_SHIFTS]));
    expect(input.shifts.every((s) => !s.enabled)).toBe(true);
    expect(input.shifts.map((s) => s.shift)).toEqual([...TRAINING_SHIFTS]);
  });

  it('devuelve copias: modificarlas no afecta al borrador', () => {
    const draft = makeDraft([A]);
    const input = toInput(draft);
    input.exerciseIds.push(B);
    (input.shifts[0] as { enabled: boolean }).enabled = false;
    expect(draft.exerciseIds).toEqual([A]);
    expect(draft.shifts[0]?.enabled).toBe(true);
  });
});

describe('isDirty', () => {
  it('no hay cambios en el borrador recién creado, también vacío', () => {
    const plan = makePlan([A, B], ['noche']);
    expect(isDirty(toDraft(plan), plan)).toBe(false);
    const empty = makePlan([]);
    expect(isDirty(toDraft(empty), empty)).toBe(false);
  });

  it('detecta un ejercicio añadido o quitado', () => {
    const plan = makePlan([A, B]);
    expect(isDirty(addExercise(toDraft(plan), C), plan)).toBe(true);
    expect(isDirty(removeExercise(toDraft(plan), A), plan)).toBe(true);
  });

  it('detecta un cambio de orden', () => {
    const plan = makePlan([A, B]);
    expect(isDirty(moveDown(toDraft(plan), A), plan)).toBe(true);
  });

  it('volver al estado original deja de estar sucio', () => {
    const plan = makePlan([A, B]);
    const back = removeExercise(addExercise(toDraft(plan), C), C);
    expect(isDirty(back, plan)).toBe(false);
    expect(isDirty(moveUp(moveDown(toDraft(plan), A), A), plan)).toBe(false);
  });

  it('detecta el cambio de estado de cada turno por separado', () => {
    const plan = makePlan([A]);
    for (const shift of TRAINING_SHIFTS) {
      const draft: PlanDraft = {
        ...toDraft(plan),
        shifts: toDraft(plan).shifts.map((s) =>
          s.shift === shift ? { ...s, enabled: !s.enabled } : s,
        ),
      };
      expect(isDirty(draft, plan)).toBe(true);
    }
  });

  it('un intento que no cambia nada (duplicado, extremo) no ensucia', () => {
    const plan = makePlan([A, B]);
    const draft = toDraft(plan);
    expect(isDirty(addExercise(draft, A), plan)).toBe(false);
    expect(isDirty(moveUp(draft, A), plan)).toBe(false);
  });
});

describe('inmutabilidad', () => {
  it('ninguna operación modifica el borrador original ni su lista', () => {
    const draft = makeDraft([A, B, C], ['casa']);
    const snapshot = JSON.stringify(draft);
    Object.freeze(draft);
    Object.freeze(draft.exerciseIds);
    Object.freeze(draft.shifts);

    addExercise(draft, uuid(9));
    removeExercise(draft, B);
    moveUp(draft, B);
    moveDown(draft, B);
    toInput(draft);

    expect(JSON.stringify(draft)).toBe(snapshot);
  });

  it('el resultado no comparte la lista con el original', () => {
    const draft = makeDraft([A, B]);
    const moved = moveDown(draft, A);
    expect(moved.exerciseIds).not.toBe(draft.exerciseIds);
    expect(draft.exerciseIds).toEqual([A, B]);
  });

  it('toDraft no modifica el plan ni comparte sus turnos', () => {
    const plan = makePlan([A], ['casa']);
    const snapshot = JSON.stringify(plan);
    const draft = toDraft(plan);
    expect(draft.shifts[0]).not.toBe(plan.shifts[0]);
    expect(JSON.stringify(plan)).toBe(snapshot);
  });
});
