import {
  MAX_PLAN_EXERCISES,
  type TrainingPlan,
  type TrainingPlanInput,
  type TrainingPlanShift,
  type TrainingShift,
} from '@dog-training/shared';

// Lógica pura del editor del plan de entrenamiento. El borrador tiene la misma forma que la petición
// del PUT (ejercicios comunes a los cuatro turnos, en orden, y el estado de cada turno), así que
// `toInput` no transforma nada. Las reglas de validación (máximo, duplicados, los cuatro turnos) son las
// de los esquemas compartidos y las vuelve a aplicar el servidor: aquí solo se evita construir un
// borrador que las incumpla.
//
// Ninguna función muta sus argumentos. Si una operación no cambia nada (ejercicio ya presente, límite
// alcanzado, extremo de la lista, ejercicio desconocido) devuelve el MISMO borrador, para que el estado
// de React no se renueve en vano.

export interface PlanDraft {
  // Ids de ejercicio en el orden común a los cuatro turnos.
  readonly exerciseIds: readonly string[];
  // Los cuatro turnos en orden fijo (casa, mañana, tarde, noche). Las operaciones de lista no los tocan.
  readonly shifts: readonly TrainingPlanShift[];
}

// Borrador inicial (o tras guardar) a partir del plan que devuelve la API.
export const toDraft = (plan: TrainingPlan): PlanDraft => ({
  exerciseIds: plan.items.map((item) => item.exercise.id),
  shifts: plan.shifts.map((shift) => ({ shift: shift.shift, enabled: shift.enabled })),
});

export const canAddExercise = (draft: PlanDraft): boolean =>
  draft.exerciseIds.length < MAX_PLAN_EXERCISES;

// Añade al final. No hace nada si ya está en el plan o si se ha alcanzado el máximo.
export const addExercise = (draft: PlanDraft, exerciseId: string): PlanDraft =>
  !canAddExercise(draft) || draft.exerciseIds.includes(exerciseId)
    ? draft
    : { ...draft, exerciseIds: [...draft.exerciseIds, exerciseId] };

export const removeExercise = (draft: PlanDraft, exerciseId: string): PlanDraft =>
  draft.exerciseIds.includes(exerciseId)
    ? { ...draft, exerciseIds: draft.exerciseIds.filter((id) => id !== exerciseId) }
    : draft;

const moveExercise = (draft: PlanDraft, exerciseId: string, offset: -1 | 1): PlanDraft => {
  const from = draft.exerciseIds.indexOf(exerciseId);
  const to = from + offset;
  if (from === -1 || to < 0 || to >= draft.exerciseIds.length) return draft;
  const exerciseIds = [...draft.exerciseIds];
  const other = exerciseIds[to];
  if (other === undefined) return draft;
  exerciseIds[to] = exerciseId;
  exerciseIds[from] = other;
  return { ...draft, exerciseIds };
};

// Una posición hacia el principio de la lista.
export const moveUp = (draft: PlanDraft, exerciseId: string): PlanDraft =>
  moveExercise(draft, exerciseId, -1);

// Una posición hacia el final de la lista.
export const moveDown = (draft: PlanDraft, exerciseId: string): PlanDraft =>
  moveExercise(draft, exerciseId, 1);

// Cambia el estado de UN turno y deja intactos los otros tres y la lista de ejercicios. Sin cambio real
// (mismo estado, o un turno que no está en el borrador) devuelve el mismo borrador.
export const setShiftEnabled = (
  draft: PlanDraft,
  shift: TrainingShift,
  enabled: boolean,
): PlanDraft => {
  const current = draft.shifts.find((s) => s.shift === shift);
  if (current === undefined || current.enabled === enabled) return draft;
  return {
    ...draft,
    shifts: draft.shifts.map((s) => (s.shift === shift ? { ...s, enabled } : s)),
  };
};

// Cuerpo del PUT /api/pets/:petId/plan (copias: el borrador no se comparte con la petición).
export const toInput = (draft: PlanDraft): TrainingPlanInput => ({
  exerciseIds: [...draft.exerciseIds],
  shifts: draft.shifts.map((shift) => ({ shift: shift.shift, enabled: shift.enabled })),
});

// ¿Difiere el borrador del último plan guardado? Importa el orden de los ejercicios y el estado de cada
// turno (comparado por turno, no por posición).
export const isDirty = (draft: PlanDraft, saved: TrainingPlan): boolean => {
  const original = toDraft(saved);
  if (draft.exerciseIds.length !== original.exerciseIds.length) return true;
  if (draft.exerciseIds.some((id, index) => id !== original.exerciseIds[index])) return true;
  return original.shifts.some(
    (shift) => draft.shifts.find((s) => s.shift === shift.shift)?.enabled !== shift.enabled,
  );
};
