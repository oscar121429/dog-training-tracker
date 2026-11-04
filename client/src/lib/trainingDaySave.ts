import type { ShiftTrainingLog, TrainingShift } from '@dog-training/shared';
import {
  applySavedLog,
  draftKey,
  findEntry,
  findShift,
  isEntryEditable,
  updateDraft,
  type DayEditState,
} from './trainingDayEdit';

// Complementos de lib/trainingDayEdit.ts para el guardado concurrente de «Entrenar». Siguen sus mismas
// reglas: son puras, no mutan y devuelven el mismo objeto cuando no cambian nada.

// Registro confirmado por el servidor para una tarjeta. A diferencia de `applySavedLog`, que siempre
// descarta el borrador de la tarjeta, aquí se conserva lo que la persona haya escrito DESPUÉS de enviar
// la petición:
//  - se aplica el registro (la base de la tarjeta pasa a ser lo guardado);
//  - el borrador previo se vuelve a poner sobre la nueva base: si coincide con lo guardado (era lo
//    enviado, o se ha vuelto a ello) desaparece; si difiere (cambios posteriores) se conserva.
// Los borradores de las demás tarjetas no se tocan en ningún caso. Debe aplicarse sobre el estado ACTUAL
// (forma funcional de `setState`), nunca sobre una copia anterior a la petición.
export const applySavedLogKeepingNewerDraft = (
  state: DayEditState,
  log: ShiftTrainingLog,
): DayEditState => {
  const current = state.drafts[draftKey(log.shift, log.exerciseId)];
  const applied = applySavedLog(state, log);
  if (current === undefined || applied === state) return applied;
  return updateDraft(applied, log.shift, log.exerciseId, current);
};

const parseKey = (key: string): { shift: TrainingShift; exerciseId: string } => {
  const separator = key.indexOf(':');
  return { shift: key.slice(0, separator) as TrainingShift, exerciseId: key.slice(separator + 1) };
};

const isEditableCard = (state: DayEditState, key: string): boolean => {
  const { shift, exerciseId } = parseKey(key);
  const shiftView = findShift(state.day, shift);
  const entry = findEntry(state.day, shift, exerciseId);
  return shiftView !== undefined && entry !== undefined && isEntryEditable(shiftView, entry, true);
};

// ¿Hay cambios sin guardar en tarjetas que SE PUEDEN editar? Un borrador de una tarjeta que ya no es
// editable (turno desactivado o ejercicio retirado tras recargar el día) no se ve ni se puede guardar,
// así que no debe bloquear la navegación.
export const hasEditableChanges = (state: DayEditState): boolean =>
  Object.keys(state.drafts).some((key) => isEditableCard(state, key));

// Quita los borradores de tarjetas que ya no son editables y dice cuántos. Si no hay ninguno, devuelve
// el mismo estado.
export const pruneUneditableDrafts = (
  state: DayEditState,
): { state: DayEditState; discarded: number } => {
  const keys = Object.keys(state.drafts).filter((key) => !isEditableCard(state, key));
  if (keys.length === 0) return { state, discarded: 0 };
  const drafts = { ...state.drafts };
  for (const key of keys) delete drafts[key];
  return { state: { ...state, drafts }, discarded: keys.length };
};
