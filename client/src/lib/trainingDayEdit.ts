import {
  TRAINING_LOG_NOTES_MAX_LENGTH,
  type LegacyTrainingLog,
  type ShiftTrainingLog,
  type TrainingDay,
  type TrainingDayEntry,
  type TrainingDayScoreInput,
  type TrainingDayShift,
  type TrainingScore,
  type TrainingShift,
} from '@dog-training/shared';

// Lógica pura de edición de un día de entrenamiento («Entrenar»). Cada ejercicio de cada turno es una
// tarjeta independiente con su propio borrador (nivel, puntuación y observaciones) y se guarda por
// separado. Los esquemas y las reglas de validación son los de `shared` (el servidor las repite); aquí
// solo se evita enviar lo que se sabe inválido.
//
// Modelo: el estado es el día que devolvió la API más un mapa de borradores. El mapa guarda SOLO los
// borradores que difieren del valor guardado de su tarjeta (`baselineFor`): una tarjeta sin entrada en
// el mapa no tiene cambios. Así «hay cambios sin guardar» es simplemente «el mapa no está vacío», y
// volver a escribir el valor original borra el borrador.
//
// Ninguna función muta sus argumentos. Si una operación no cambia nada, devuelve el MISMO objeto, para
// que el estado de React no se renueve en vano.

// Valores de los controles de una tarjeta. `levelId` vacío = ningún nivel elegido; `score` null = sin
// puntuar (nunca un 0 implícito); `notes` es el texto del cuadro (vacío = sin observaciones).
export interface ExerciseDraft {
  readonly levelId: string;
  readonly score: TrainingScore | null;
  readonly notes: string;
}

// Borradores por tarjeta (turno + ejercicio), solo los que difieren de lo guardado.
export type DayDrafts = Readonly<Record<string, ExerciseDraft>>;

export interface DayEditState {
  readonly day: TrainingDay;
  readonly drafts: DayDrafts;
}

export const draftKey = (shift: TrainingShift, exerciseId: string): string =>
  `${shift}:${exerciseId}`;

export const initialEditState = (day: TrainingDay): DayEditState => ({ day, drafts: {} });

export const findShift = (day: TrainingDay, shift: TrainingShift): TrainingDayShift | undefined =>
  day.shifts.find((item) => item.shift === shift);

export const findEntry = (
  day: TrainingDay,
  shift: TrainingShift,
  exerciseId: string,
): TrainingDayEntry | undefined =>
  findShift(day, shift)?.entries.find((entry) => entry.exercise.id === exerciseId);

// ---------------------------------------------------------------------------------------------------
// Valores guardados -> controles
// ---------------------------------------------------------------------------------------------------

// Valores iniciales de los controles de una tarjeta: el registro existente; si no existe, el último
// nivel usado con ese ejercicio (`suggestedLevelId`) y sin puntuar; si tampoco hay sugerencia, sin nivel
// (hay que elegirlo a mano).
export const baselineFor = (entry: TrainingDayEntry): ExerciseDraft =>
  entry.log === null
    ? { levelId: entry.suggestedLevelId ?? '', score: null, notes: '' }
    : {
        levelId: entry.log.levelId,
        score: entry.log.score as TrainingScore,
        notes: entry.log.notes ?? '',
      };

// Las observaciones se guardan recortadas y una cadena vacía es «sin observaciones».
const normalizeNotes = (notes: string): string => notes.trim();

const sameDraft = (a: ExerciseDraft, b: ExerciseDraft): boolean =>
  a.levelId === b.levelId &&
  a.score === b.score &&
  normalizeNotes(a.notes) === normalizeNotes(b.notes);

// ---------------------------------------------------------------------------------------------------
// Borradores
// ---------------------------------------------------------------------------------------------------

const sameFields = (a: ExerciseDraft, b: ExerciseDraft): boolean =>
  a.levelId === b.levelId && a.score === b.score && a.notes === b.notes;

// Valores que muestra la tarjeta: su borrador, o lo guardado si no tiene.
export const draftFor = (
  drafts: DayDrafts,
  shift: TrainingShift,
  entry: TrainingDayEntry,
): ExerciseDraft => drafts[draftKey(shift, entry.exercise.id)] ?? baselineFor(entry);

// Cambia uno o varios controles de una tarjeta. Si el resultado coincide con lo guardado, el borrador
// desaparece. Una tarjeta que no existe en el día no se toca.
export const updateDraft = (
  state: DayEditState,
  shift: TrainingShift,
  exerciseId: string,
  patch: Partial<ExerciseDraft>,
): DayEditState => {
  const entry = findEntry(state.day, shift, exerciseId);
  if (entry === undefined) return state;
  const key = draftKey(shift, exerciseId);
  const current = state.drafts[key] ?? baselineFor(entry);
  const next: ExerciseDraft = { ...current, ...patch };
  if (sameDraft(next, baselineFor(entry))) return discardDraft(state, shift, exerciseId);
  if (state.drafts[key] !== undefined && sameFields(state.drafts[key], next)) return state;
  return { ...state, drafts: { ...state.drafts, [key]: next } };
};

// Descarta el borrador de UNA tarjeta (vuelve a lo guardado) y deja los demás.
export const discardDraft = (
  state: DayEditState,
  shift: TrainingShift,
  exerciseId: string,
): DayEditState => {
  const key = draftKey(shift, exerciseId);
  if (state.drafts[key] === undefined) return state;
  const drafts = { ...state.drafts };
  delete drafts[key];
  return { ...state, drafts };
};

// Descarta todos los borradores (el botón «Descartar» de la pantalla).
export const discardAllDrafts = (state: DayEditState): DayEditState =>
  Object.keys(state.drafts).length === 0 ? state : { ...state, drafts: {} };

// ¿Tiene la tarjeta cambios sin guardar?
export const isEntryDirty = (
  state: DayEditState,
  shift: TrainingShift,
  exerciseId: string,
): boolean => state.drafts[draftKey(shift, exerciseId)] !== undefined;

// ¿Hay algún cambio sin guardar en el día? Es lo que activa la protección de navegación.
export const hasUnsavedChanges = (state: DayEditState): boolean =>
  Object.keys(state.drafts).length > 0;

// Cuántas tarjetas tienen cambios sin guardar.
export const countDirtyEntries = (state: DayEditState): number => Object.keys(state.drafts).length;

// ---------------------------------------------------------------------------------------------------
// Qué se puede hacer con cada tarjeta
// ---------------------------------------------------------------------------------------------------

// Una tarjeta es editable solo si el turno está activo, el ejercicio sigue en el plan y la fecha está
// dentro del intervalo de registro. Si no, es de solo lectura (turno desactivado, ejercicio retirado,
// fecha fuera de intervalo).
export const isEntryEditable = (
  shift: TrainingDayShift,
  entry: TrainingDayEntry,
  dateEditable: boolean,
): boolean => dateEditable && shift.enabled && entry.planned;

// Quitar la puntuación: solo si hay registro y la tarjeta es editable (turno activo).
export const canDeleteEntryLog = (
  shift: TrainingDayShift,
  entry: TrainingDayEntry,
  dateEditable: boolean,
): boolean => entry.log !== null && isEntryEditable(shift, entry, dateEditable);

// ---------------------------------------------------------------------------------------------------
// Validación y guardado
// ---------------------------------------------------------------------------------------------------

export interface DraftIssues {
  levelId?: string;
  score?: string;
  notes?: string;
}

// Problemas de un borrador, por campo (mensajes en español para mostrar junto al control). Vacío si se
// puede guardar. El nivel debe ser uno de los del ejercicio.
export const draftIssues = (entry: TrainingDayEntry, draft: ExerciseDraft): DraftIssues => {
  const issues: DraftIssues = {};
  if (!entry.exercise.levels.some((level) => level.id === draft.levelId)) {
    issues.levelId = 'Selecciona un nivel';
  }
  if (draft.score === null) issues.score = 'Selecciona una puntuación';
  if (Array.from(normalizeNotes(draft.notes)).length > TRAINING_LOG_NOTES_MAX_LENGTH) {
    issues.notes = `Las observaciones no pueden superar los ${TRAINING_LOG_NOTES_MAX_LENGTH} caracteres`;
  }
  return issues;
};

// ¿Se puede guardar la tarjeta ahora? Editable, con cambios y sin problemas.
export const canSaveEntry = (
  state: DayEditState,
  shift: TrainingShift,
  exerciseId: string,
  dateEditable: boolean,
): boolean => {
  const shiftView = findShift(state.day, shift);
  const entry = findEntry(state.day, shift, exerciseId);
  if (shiftView === undefined || entry === undefined) return false;
  if (!isEntryEditable(shiftView, entry, dateEditable)) return false;
  if (!isEntryDirty(state, shift, exerciseId)) return false;
  return Object.keys(draftIssues(entry, draftFor(state.drafts, shift, entry))).length === 0;
};

// Cuerpo del PUT de una tarjeta, o null si el borrador no es válido todavía.
export const toScoreInput = (
  entry: TrainingDayEntry,
  draft: ExerciseDraft,
): TrainingDayScoreInput | null => {
  if (Object.keys(draftIssues(entry, draft)).length > 0 || draft.score === null) return null;
  const notes = normalizeNotes(draft.notes);
  return { levelId: draft.levelId, score: draft.score, notes: notes === '' ? null : notes };
};

// ---------------------------------------------------------------------------------------------------
// Aplicar el resultado de guardar o quitar al estado del día
// ---------------------------------------------------------------------------------------------------

// Registro guardado: sustituye el `log` de su tarjeta (mismo turno y ejercicio) y borra SOLO el borrador
// de esa tarjeta; los demás borradores se conservan tal cual. Un registro cuya tarjeta no existe en el
// día no cambia nada.
export const applySavedLog = (state: DayEditState, log: ShiftTrainingLog): DayEditState => {
  if (findEntry(state.day, log.shift, log.exerciseId) === undefined) return state;
  const day: TrainingDay = {
    ...state.day,
    shifts: state.day.shifts.map((shift) =>
      shift.shift !== log.shift
        ? shift
        : {
            ...shift,
            entries: shift.entries.map((entry) =>
              entry.exercise.id === log.exerciseId ? { ...entry, log } : entry,
            ),
          },
    ),
  };
  return discardDraft({ ...state, day }, log.shift, log.exerciseId);
};

// Registro eliminado (por id): la tarjeta vuelve a «sin puntuar» y se descarta SOLO su borrador. Un
// ejercicio retirado del plan solo estaba en pantalla por ese registro, así que desaparece. Los
// registros sin turno se quitan de su apartado. Un id desconocido no cambia nada.
//
// Cómo se quita una puntuación (flujo para la pantalla, E5):
//  1. DELETE /api/training-logs/:id. Si falla, no se toca el estado.
//  2. Con la respuesta correcta, `setState((current) => applyDeletedLog(current, logId))`: la tarjeta
//     queda sin puntuar de inmediato.
//  3. Se vuelve a pedir el día con `getDay(petId, date)` para recuperar el `suggestedLevelId` que
//     calcula el servidor (el nivel con el que se rellena una tarjeta sin registro).
//  4. Al llegar la respuesta se aplica con la forma funcional,
//     `setState((current) => reloadDay(current, freshDay))`, NUNCA con una copia del estado tomada
//     antes de la petición: así se conservan los borradores que se hayan escrito mientras tanto y los
//     de las demás tarjetas. `reloadDay` ignora el día recibido si su fecha ya no es la de pantalla
//     (se cambió de fecha durante la petición); la pantalla debe además descartar la respuesta si
//     cambió la mascota.
//  Si la recarga falla, la tarjeta ya está sin puntuar y solo queda sin actualizar la sugerencia de
//  nivel: se ofrece la recarga manual, sin perder borradores.
export const applyDeletedLog = (state: DayEditState, logId: string): DayEditState => {
  const owner = state.day.shifts.find((shift) => shift.entries.some((e) => e.log?.id === logId));
  const target = owner?.entries.find((entry) => entry.log?.id === logId);
  if (owner !== undefined && target !== undefined) {
    const day: TrainingDay = {
      ...state.day,
      shifts: state.day.shifts.map((shift) =>
        shift !== owner
          ? shift
          : {
              ...shift,
              entries: shift.entries.flatMap((entry) => {
                if (entry !== target) return [entry];
                return entry.planned ? [{ ...entry, log: null }] : [];
              }),
            },
      ),
    };
    return discardDraft({ ...state, day }, owner.shift, target.exercise.id);
  }
  if (!state.day.legacyLogs.some((log) => log.id === logId)) return state;
  const legacyLogs: LegacyTrainingLog[] = state.day.legacyLogs.filter((log) => log.id !== logId);
  return { ...state, day: { ...state.day, legacyLogs } };
};

// Día recargado desde el servidor: se conservan los borradores cuya tarjeta sigue existiendo y siguen
// difiriendo de lo guardado; el resto se descarta (la tarjeta ha desaparecido o ya coincide). Si el día
// recibido es de otra fecha que el mostrado, es una respuesta tardía y no cambia nada. Sirve tanto para
// la recarga tras quitar una puntuación (ver `applyDeletedLog`) como para la recarga manual tras un 404
// o un 409. Debe aplicarse sobre el estado ACTUAL (forma funcional de `setState`), no sobre una copia
// antigua.
export const reloadDay = (state: DayEditState, day: TrainingDay): DayEditState => {
  if (day.date !== state.day.date) return state;
  const drafts: Record<string, ExerciseDraft> = {};
  for (const [key, draft] of Object.entries(state.drafts)) {
    const separator = key.indexOf(':');
    const shift = key.slice(0, separator) as TrainingShift;
    const entry = findEntry(day, shift, key.slice(separator + 1));
    if (entry !== undefined && !sameDraft(draft, baselineFor(entry))) drafts[key] = draft;
  }
  return { day, drafts };
};

// ---------------------------------------------------------------------------------------------------
// Plan común frente a ejercicios retirados, y resúmenes
// ---------------------------------------------------------------------------------------------------

// Separa las tarjetas de un turno: las del plan (en el orden del plan) y las de ejercicios retirados
// que conservan un registro (histórico, de solo lectura).
export const splitEntries = (
  shift: TrainingDayShift,
): { planned: TrainingDayEntry[]; retired: TrainingDayEntry[] } => ({
  planned: shift.entries.filter((entry) => entry.planned),
  retired: shift.entries.filter((entry) => !entry.planned),
});

export interface ShiftSummary {
  // Ejercicios del plan en el turno.
  planned: number;
  // De ellos, los que tienen puntuación guardada.
  scored: number;
  // De ellos, los que siguen sin puntuar.
  pending: number;
  // Ejercicios retirados del plan que conservan registro en el turno.
  retired: number;
}

export const summarizeShift = (shift: TrainingDayShift): ShiftSummary => {
  const { planned, retired } = splitEntries(shift);
  const scored = planned.filter((entry) => entry.log !== null).length;
  return {
    planned: planned.length,
    scored,
    pending: planned.length - scored,
    retired: retired.length,
  };
};

export interface DaySummary {
  shifts: Record<TrainingShift, ShiftSummary>;
  // Total de los turnos ACTIVOS (un turno desactivado no cuenta como pendiente).
  planned: number;
  scored: number;
  pending: number;
  retired: number;
  // Registros del día sin turno.
  legacy: number;
}

export const summarizeDay = (day: TrainingDay): DaySummary => {
  const shifts = {} as Record<TrainingShift, ShiftSummary>;
  const total = { planned: 0, scored: 0, pending: 0, retired: 0 };
  for (const shift of day.shifts) {
    const summary = summarizeShift(shift);
    shifts[shift.shift] = summary;
    if (!shift.enabled) continue;
    total.planned += summary.planned;
    total.scored += summary.scored;
    total.pending += summary.pending;
    total.retired += summary.retired;
  }
  return { shifts, ...total, legacy: day.legacyLogs.length };
};
