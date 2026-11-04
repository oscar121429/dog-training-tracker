import {
  TRAINING_LOG_NOTES_MAX_LENGTH,
  TRAINING_SHIFTS,
  trainingDayScoreInputSchema,
  type Exercise,
  type LegacyTrainingLog,
  type ShiftTrainingLog,
  type TrainingDay,
  type TrainingDayEntry,
  type TrainingShift,
} from '@dog-training/shared';
import { describe, expect, it } from 'vitest';
import {
  applyDeletedLog,
  applySavedLog,
  baselineFor,
  canDeleteEntryLog,
  canSaveEntry,
  countDirtyEntries,
  discardAllDrafts,
  discardDraft,
  draftFor,
  draftIssues,
  draftKey,
  findEntry,
  hasUnsavedChanges,
  initialEditState,
  isEntryDirty,
  isEntryEditable,
  reloadDay,
  splitEntries,
  summarizeDay,
  summarizeShift,
  toScoreInput,
  updateDraft,
  type DayEditState,
} from './trainingDayEdit';

const uuid = (prefix: string, n: number): string =>
  `${prefix}-2c0a-4a43-8d57-${String(n).padStart(12, '0')}`;
const PET_ID = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const STAMP = '2026-11-04T10:00:00.000Z';

const makeExercise = (n: number, name: string): Exercise => ({
  id: uuid('7a1f3b0e', n),
  scope: 'global',
  name,
  category: 'obediencia',
  description: `Descripción de ${name}`,
  levels: (['facil', 'intermedio', 'avanzado'] as const).map((difficulty, i) => ({
    id: uuid('8a1f3b0e', n * 10 + i),
    difficulty,
    instructions: `Instrucciones ${difficulty}`,
    successCriteria: `Criterio ${difficulty}`,
  })),
  createdAt: STAMP,
  updatedAt: STAMP,
});

const SIT = makeExercise(1, 'Sentado');
const DOWN = makeExercise(2, 'Tumbado');
const STAY = makeExercise(3, 'Quieto');
const RETIRED = makeExercise(4, 'Junto');

const levelOf = (exercise: Exercise, index: number): string => exercise.levels[index]!.id;

let logCounter = 0;
const makeLog = (
  exercise: Exercise,
  shift: TrainingShift,
  overrides: Partial<ShiftTrainingLog> = {},
): ShiftTrainingLog => {
  logCounter += 1;
  return {
    id: uuid('9c1f3b0e', logCounter),
    petId: PET_ID,
    petName: 'Luna',
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    levelId: levelOf(exercise, 0),
    difficulty: 'facil',
    shift,
    trainedOn: '2026-11-04',
    score: 3,
    notes: null,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  };
};

const makeEntry = (
  exercise: Exercise,
  log: ShiftTrainingLog | null = null,
  options: { planned?: boolean; suggestedLevelId?: string | null } = {},
): TrainingDayEntry => ({
  exercise,
  planned: options.planned ?? true,
  suggestedLevelId: options.suggestedLevelId ?? null,
  log,
});

const makeDay = (
  entries: Partial<Record<TrainingShift, TrainingDayEntry[]>>,
  options: { disabled?: TrainingShift[]; legacyLogs?: LegacyTrainingLog[] } = {},
): TrainingDay => ({
  date: '2026-11-04',
  shifts: TRAINING_SHIFTS.map((shift) => ({
    shift,
    enabled: !(options.disabled ?? []).includes(shift),
    entries: entries[shift] ?? [],
  })),
  legacyLogs: options.legacyLogs ?? [],
});

const planEntries = (): TrainingDayEntry[] => [makeEntry(SIT), makeEntry(DOWN), makeEntry(STAY)];
const fullDay = (): TrainingDay =>
  makeDay({
    casa: planEntries(),
    manana: planEntries(),
    tarde: planEntries(),
    noche: planEntries(),
  });

const entryOf = (day: TrainingDay, shift: TrainingShift, exercise: Exercise): TrainingDayEntry => {
  const entry = findEntry(day, shift, exercise.id);
  if (entry === undefined) throw new Error('entrada de prueba inexistente');
  return entry;
};

describe('baselineFor / valores de los controles', () => {
  it('sin registro y sin sugerencia: sin nivel, sin puntuar y sin observaciones', () => {
    expect(baselineFor(makeEntry(SIT))).toEqual({ levelId: '', score: null, notes: '' });
  });

  it('sin registro y con sugerencia: usa suggestedLevelId, pero no puntúa', () => {
    const entry = makeEntry(SIT, null, { suggestedLevelId: levelOf(SIT, 1) });
    expect(baselineFor(entry)).toEqual({ levelId: levelOf(SIT, 1), score: null, notes: '' });
  });

  it('con registro: usa el del registro, aunque haya sugerencia', () => {
    const log = makeLog(SIT, 'manana', { levelId: levelOf(SIT, 2), score: 0, notes: 'Bien' });
    const entry = makeEntry(SIT, log, { suggestedLevelId: levelOf(SIT, 1) });
    expect(baselineFor(entry)).toEqual({ levelId: levelOf(SIT, 2), score: 0, notes: 'Bien' });
  });

  it('un 0 guardado es un 0, no «sin puntuar»', () => {
    expect(baselineFor(makeEntry(SIT, makeLog(SIT, 'casa', { score: 0 }))).score).toBe(0);
  });

  it('observaciones null se muestran como cadena vacía', () => {
    expect(baselineFor(makeEntry(SIT, makeLog(SIT, 'casa', { notes: null }))).notes).toBe('');
  });
});

describe('borradores: sin cambios y con cambios', () => {
  it('un estado nuevo no tiene cambios y las tarjetas muestran lo guardado', () => {
    const state = initialEditState(fullDay());
    expect(hasUnsavedChanges(state)).toBe(false);
    expect(countDirtyEntries(state)).toBe(0);
    expect(draftFor(state.drafts, 'casa', entryOf(state.day, 'casa', SIT))).toEqual(
      baselineFor(entryOf(state.day, 'casa', SIT)),
    );
  });

  it('editar una tarjeta crea su borrador y marca cambios', () => {
    const state = updateDraft(initialEditState(fullDay()), 'casa', SIT.id, { score: 2 });
    expect(hasUnsavedChanges(state)).toBe(true);
    expect(isEntryDirty(state, 'casa', SIT.id)).toBe(true);
    expect(isEntryDirty(state, 'casa', DOWN.id)).toBe(false);
    expect(draftFor(state.drafts, 'casa', entryOf(state.day, 'casa', SIT)).score).toBe(2);
  });

  it('el mismo ejercicio en otro turno es otra tarjeta independiente', () => {
    const state = updateDraft(initialEditState(fullDay()), 'casa', SIT.id, { score: 2 });
    expect(isEntryDirty(state, 'manana', SIT.id)).toBe(false);
    expect(draftFor(state.drafts, 'manana', entryOf(state.day, 'manana', SIT)).score).toBeNull();
  });

  it('los cambios sucesivos de una tarjeta se acumulan en su borrador', () => {
    let state = initialEditState(fullDay());
    state = updateDraft(state, 'tarde', SIT.id, { levelId: levelOf(SIT, 1) });
    state = updateDraft(state, 'tarde', SIT.id, { score: 4 });
    state = updateDraft(state, 'tarde', SIT.id, { notes: 'Muy bien' });
    expect(draftFor(state.drafts, 'tarde', entryOf(state.day, 'tarde', SIT))).toEqual({
      levelId: levelOf(SIT, 1),
      score: 4,
      notes: 'Muy bien',
    });
    expect(countDirtyEntries(state)).toBe(1);
  });

  it('volver al valor guardado elimina el borrador (ya no hay cambios)', () => {
    let state = initialEditState(fullDay());
    state = updateDraft(state, 'casa', SIT.id, { notes: 'Algo' });
    expect(hasUnsavedChanges(state)).toBe(true);
    state = updateDraft(state, 'casa', SIT.id, { notes: '' });
    expect(hasUnsavedChanges(state)).toBe(false);
  });

  it('las observaciones solo con espacios no cuentan como cambio', () => {
    const state = updateDraft(initialEditState(fullDay()), 'casa', SIT.id, { notes: '   ' });
    expect(hasUnsavedChanges(state)).toBe(false);
  });

  it('con un registro guardado, repetir su puntuación no es un cambio, pero cambiarla sí', () => {
    const log = makeLog(SIT, 'casa', { score: 3, notes: 'Ok' });
    const base = initialEditState(makeDay({ casa: [makeEntry(SIT, log)] }));
    expect(hasUnsavedChanges(updateDraft(base, 'casa', SIT.id, { score: 3 }))).toBe(false);
    expect(hasUnsavedChanges(updateDraft(base, 'casa', SIT.id, { score: 0 }))).toBe(true);
  });

  it('una operación sin efecto devuelve el mismo estado', () => {
    const state = initialEditState(fullDay());
    expect(updateDraft(state, 'casa', SIT.id, { score: null })).toBe(state);
    const edited = updateDraft(state, 'casa', SIT.id, { score: 1 });
    expect(updateDraft(edited, 'casa', SIT.id, { score: 1 })).toBe(edited);
    expect(discardDraft(state, 'casa', SIT.id)).toBe(state);
    expect(discardAllDrafts(state)).toBe(state);
  });

  it('una tarjeta inexistente no se toca', () => {
    const state = initialEditState(fullDay());
    expect(updateDraft(state, 'casa', RETIRED.id, { score: 1 })).toBe(state);
  });

  it('no muta el estado anterior', () => {
    const state = initialEditState(fullDay());
    const snapshot = JSON.stringify(state);
    updateDraft(state, 'casa', SIT.id, { score: 4 });
    expect(JSON.stringify(state)).toBe(snapshot);
  });

  it('varios ejercicios modificados a la vez', () => {
    let state = initialEditState(fullDay());
    state = updateDraft(state, 'casa', SIT.id, { score: 1 });
    state = updateDraft(state, 'casa', DOWN.id, { score: 2 });
    state = updateDraft(state, 'noche', STAY.id, { notes: 'Cansado' });
    expect(countDirtyEntries(state)).toBe(3);
    expect(Object.keys(state.drafts).sort()).toEqual(
      [draftKey('casa', SIT.id), draftKey('casa', DOWN.id), draftKey('noche', STAY.id)].sort(),
    );
  });

  it('descartar una tarjeta conserva las demás; descartar todo las quita todas', () => {
    let state = initialEditState(fullDay());
    state = updateDraft(state, 'casa', SIT.id, { score: 1 });
    state = updateDraft(state, 'casa', DOWN.id, { score: 2 });
    const one = discardDraft(state, 'casa', SIT.id);
    expect(isEntryDirty(one, 'casa', SIT.id)).toBe(false);
    expect(isEntryDirty(one, 'casa', DOWN.id)).toBe(true);
    expect(hasUnsavedChanges(discardAllDrafts(state))).toBe(false);
  });
});

describe('validación y guardado', () => {
  const complete = { levelId: levelOf(SIT, 0), score: 3 as const, notes: '' };

  it('un borrador completo no tiene problemas', () => {
    expect(draftIssues(makeEntry(SIT), complete)).toEqual({});
  });

  it('sin nivel ni puntuación: dos problemas', () => {
    expect(draftIssues(makeEntry(SIT), { levelId: '', score: null, notes: '' })).toEqual({
      levelId: 'Selecciona un nivel',
      score: 'Selecciona una puntuación',
    });
  });

  it('un nivel de otro ejercicio no es válido', () => {
    expect(draftIssues(makeEntry(SIT), { ...complete, levelId: levelOf(DOWN, 0) }).levelId).toBe(
      'Selecciona un nivel',
    );
  });

  it('el 0 es una puntuación válida', () => {
    expect(draftIssues(makeEntry(SIT), { ...complete, score: 0 })).toEqual({});
  });

  it('las observaciones tienen un máximo de caracteres (por caracteres, no unidades UTF-16)', () => {
    const max = '😀'.repeat(TRAINING_LOG_NOTES_MAX_LENGTH);
    expect(draftIssues(makeEntry(SIT), { ...complete, notes: max })).toEqual({});
    expect(draftIssues(makeEntry(SIT), { ...complete, notes: max + 'a' }).notes).toMatch(
      /no pueden superar/,
    );
    // Los espacios de los extremos no cuentan.
    expect(draftIssues(makeEntry(SIT), { ...complete, notes: ` ${max} ` })).toEqual({});
  });

  it('toScoreInput genera un cuerpo aceptado por el esquema compartido', () => {
    const input = toScoreInput(makeEntry(SIT), { ...complete, notes: '  Muy bien  ' });
    expect(input).toEqual({ levelId: levelOf(SIT, 0), score: 3, notes: 'Muy bien' });
    expect(trainingDayScoreInputSchema.safeParse(input).success).toBe(true);
  });

  it('toScoreInput convierte observaciones vacías en null', () => {
    expect(toScoreInput(makeEntry(SIT), { ...complete, notes: '   ' })?.notes).toBeNull();
  });

  it('toScoreInput devuelve null si el borrador no es válido', () => {
    expect(toScoreInput(makeEntry(SIT), { levelId: '', score: 2, notes: '' })).toBeNull();
    expect(toScoreInput(makeEntry(SIT), { ...complete, score: null })).toBeNull();
  });

  it('canSaveEntry exige cambios, datos completos y tarjeta editable', () => {
    const entry = makeEntry(SIT, null, { suggestedLevelId: levelOf(SIT, 0) });
    let state = initialEditState(makeDay({ casa: [entry] }));
    expect(canSaveEntry(state, 'casa', SIT.id, true)).toBe(false); // sin cambios
    state = updateDraft(state, 'casa', SIT.id, { notes: 'Solo nota' });
    expect(canSaveEntry(state, 'casa', SIT.id, true)).toBe(false); // falta puntuación
    state = updateDraft(state, 'casa', SIT.id, { score: 4 });
    expect(canSaveEntry(state, 'casa', SIT.id, true)).toBe(true);
    expect(canSaveEntry(state, 'casa', SIT.id, false)).toBe(false); // fecha fuera de intervalo
    expect(canSaveEntry(state, 'manana', SIT.id, true)).toBe(false); // tarjeta inexistente
  });

  it('sin sugerencia hay que elegir el nivel a mano', () => {
    let state = initialEditState(makeDay({ casa: [makeEntry(SIT)] }));
    state = updateDraft(state, 'casa', SIT.id, { score: 2 });
    expect(canSaveEntry(state, 'casa', SIT.id, true)).toBe(false);
    state = updateDraft(state, 'casa', SIT.id, { levelId: levelOf(SIT, 2) });
    expect(canSaveEntry(state, 'casa', SIT.id, true)).toBe(true);
  });

  it('no se puede guardar en un turno desactivado ni un ejercicio retirado', () => {
    const day = makeDay(
      {
        casa: [makeEntry(SIT)],
        noche: [makeEntry(RETIRED, makeLog(RETIRED, 'noche'), { planned: false })],
      },
      { disabled: ['casa'] },
    );
    let state = initialEditState(day);
    state = updateDraft(state, 'casa', SIT.id, { levelId: levelOf(SIT, 0), score: 1 });
    state = updateDraft(state, 'noche', RETIRED.id, { score: 0 });
    expect(canSaveEntry(state, 'casa', SIT.id, true)).toBe(false);
    expect(canSaveEntry(state, 'noche', RETIRED.id, true)).toBe(false);
  });
});

describe('tarjetas editables y de solo lectura', () => {
  const day = makeDay(
    {
      casa: [makeEntry(SIT, makeLog(SIT, 'casa'))],
      manana: [
        makeEntry(SIT, makeLog(SIT, 'manana')),
        makeEntry(RETIRED, makeLog(RETIRED, 'manana'), { planned: false }),
        makeEntry(DOWN),
      ],
    },
    { disabled: ['casa'] },
  );
  const shift = (name: TrainingShift) => day.shifts.find((s) => s.shift === name)!;

  it('turno activo, ejercicio del plan y fecha en intervalo: editable', () => {
    expect(isEntryEditable(shift('manana'), entryOf(day, 'manana', SIT), true)).toBe(true);
  });

  it('turno desactivado: solo lectura', () => {
    expect(isEntryEditable(shift('casa'), entryOf(day, 'casa', SIT), true)).toBe(false);
  });

  it('ejercicio retirado del plan: solo lectura', () => {
    expect(isEntryEditable(shift('manana'), entryOf(day, 'manana', RETIRED), true)).toBe(false);
  });

  it('fecha fuera del intervalo: solo lectura', () => {
    expect(isEntryEditable(shift('manana'), entryOf(day, 'manana', SIT), false)).toBe(false);
  });

  it('quitar la puntuación: solo con registro y en tarjeta editable', () => {
    expect(canDeleteEntryLog(shift('manana'), entryOf(day, 'manana', SIT), true)).toBe(true);
    expect(canDeleteEntryLog(shift('manana'), entryOf(day, 'manana', DOWN), true)).toBe(false); // sin registro
    expect(canDeleteEntryLog(shift('casa'), entryOf(day, 'casa', SIT), true)).toBe(false); // turno desactivado
    expect(canDeleteEntryLog(shift('manana'), entryOf(day, 'manana', RETIRED), true)).toBe(false);
    expect(canDeleteEntryLog(shift('manana'), entryOf(day, 'manana', SIT), false)).toBe(false);
  });
});

describe('applySavedLog', () => {
  it('actualiza solo la tarjeta guardada y borra solo su borrador', () => {
    let state = initialEditState(fullDay());
    state = updateDraft(state, 'casa', SIT.id, { levelId: levelOf(SIT, 0), score: 3 });
    state = updateDraft(state, 'casa', DOWN.id, { score: 1, notes: 'Pendiente' });
    state = updateDraft(state, 'noche', SIT.id, { score: 2 });

    const saved = makeLog(SIT, 'casa', { score: 3 });
    const next = applySavedLog(state, saved);

    expect(entryOf(next.day, 'casa', SIT).log).toBe(saved);
    expect(isEntryDirty(next, 'casa', SIT.id)).toBe(false);
    // Los borradores de los demás ejercicios y turnos se conservan intactos.
    expect(next.drafts[draftKey('casa', DOWN.id)]).toBe(state.drafts[draftKey('casa', DOWN.id)]);
    expect(next.drafts[draftKey('noche', SIT.id)]).toBe(state.drafts[draftKey('noche', SIT.id)]);
    expect(countDirtyEntries(next)).toBe(2);
    // Las demás tarjetas no cambian de referencia.
    expect(entryOf(next.day, 'casa', DOWN)).toBe(entryOf(state.day, 'casa', DOWN));
    expect(entryOf(next.day, 'noche', SIT).log).toBeNull();
  });

  it('tras guardar, lo guardado pasa a ser la base de la tarjeta', () => {
    let state = initialEditState(fullDay());
    state = updateDraft(state, 'casa', SIT.id, { levelId: levelOf(SIT, 1), score: 4, notes: 'Ok' });
    const next = applySavedLog(
      state,
      makeLog(SIT, 'casa', { levelId: levelOf(SIT, 1), score: 4, notes: 'Ok' }),
    );
    expect(baselineFor(entryOf(next.day, 'casa', SIT))).toEqual({
      levelId: levelOf(SIT, 1),
      score: 4,
      notes: 'Ok',
    });
    expect(hasUnsavedChanges(next)).toBe(false);
    // Editar de nuevo parte del valor guardado.
    expect(hasUnsavedChanges(updateDraft(next, 'casa', SIT.id, { score: 4 }))).toBe(false);
    expect(hasUnsavedChanges(updateDraft(next, 'casa', SIT.id, { score: 2 }))).toBe(true);
  });

  it('actualizar un registro existente lo sustituye', () => {
    const old = makeLog(SIT, 'tarde', { score: 1 });
    const state = initialEditState(makeDay({ tarde: [makeEntry(SIT, old)] }));
    const updated = { ...old, score: 4, updatedAt: '2026-11-04T11:00:00.000Z' };
    expect(entryOf(applySavedLog(state, updated).day, 'tarde', SIT).log).toBe(updated);
  });

  it('no muta el estado anterior', () => {
    const state = initialEditState(fullDay());
    const snapshot = JSON.stringify(state);
    applySavedLog(state, makeLog(SIT, 'casa'));
    expect(JSON.stringify(state)).toBe(snapshot);
  });

  it('un registro sin tarjeta en el día no cambia nada', () => {
    const state = initialEditState(fullDay());
    expect(applySavedLog(state, makeLog(RETIRED, 'casa'))).toBe(state);
  });
});

describe('applyDeletedLog', () => {
  it('deja la tarjeta sin puntuar, descarta su borrador y conserva los demás', () => {
    const log = makeLog(SIT, 'manana', { score: 3 });
    let state = initialEditState(
      makeDay({
        manana: [makeEntry(SIT, log, { suggestedLevelId: levelOf(SIT, 1) }), makeEntry(DOWN)],
      }),
    );
    state = updateDraft(state, 'manana', SIT.id, { score: 1 });
    state = updateDraft(state, 'manana', DOWN.id, { score: 2 });

    const next = applyDeletedLog(state, log.id);

    expect(entryOf(next.day, 'manana', SIT).log).toBeNull();
    expect(entryOf(next.day, 'manana', SIT).planned).toBe(true);
    expect(isEntryDirty(next, 'manana', SIT.id)).toBe(false);
    expect(isEntryDirty(next, 'manana', DOWN.id)).toBe(true);
    // Sin registro, el nivel inicial vuelve a ser la sugerencia y no hay puntuación.
    expect(baselineFor(entryOf(next.day, 'manana', SIT))).toEqual({
      levelId: levelOf(SIT, 1),
      score: null,
      notes: '',
    });
  });

  it('el mismo ejercicio en otros turnos no se toca', () => {
    const log = makeLog(SIT, 'casa');
    const other = makeLog(SIT, 'tarde');
    const state = initialEditState(
      makeDay({ casa: [makeEntry(SIT, log)], tarde: [makeEntry(SIT, other)] }),
    );
    const next = applyDeletedLog(state, log.id);
    expect(entryOf(next.day, 'casa', SIT).log).toBeNull();
    expect(entryOf(next.day, 'tarde', SIT).log).toBe(other);
  });

  it('un ejercicio retirado desaparece al quedarse sin registro', () => {
    const log = makeLog(RETIRED, 'noche');
    const state = initialEditState(
      makeDay({ noche: [makeEntry(RETIRED, log, { planned: false }), makeEntry(SIT)] }),
    );
    const next = applyDeletedLog(state, log.id);
    expect(findEntry(next.day, 'noche', RETIRED.id)).toBeUndefined();
    expect(findEntry(next.day, 'noche', SIT.id)).toBeDefined();
  });

  it('elimina un registro sin turno de su apartado', () => {
    const legacy: LegacyTrainingLog = { ...makeLog(SIT, 'casa'), shift: null };
    const other: LegacyTrainingLog = { ...makeLog(DOWN, 'casa'), shift: null };
    let state = initialEditState(
      makeDay({ casa: [makeEntry(SIT)] }, { legacyLogs: [legacy, other] }),
    );
    state = updateDraft(state, 'casa', SIT.id, { score: 2 });
    const next = applyDeletedLog(state, legacy.id);
    expect(next.day.legacyLogs).toEqual([other]);
    expect(next.drafts).toBe(state.drafts);
  });

  it('un id desconocido no cambia nada y no muta', () => {
    const state = initialEditState(fullDay());
    expect(applyDeletedLog(state, uuid('9c1f3b0e', 9999))).toBe(state);
  });
});

describe('reloadDay', () => {
  it('conserva los borradores que siguen difiriendo y descarta los demás', () => {
    let state: DayEditState = initialEditState(fullDay());
    state = updateDraft(state, 'casa', SIT.id, { score: 2 });
    state = updateDraft(state, 'casa', DOWN.id, { score: 3, levelId: levelOf(DOWN, 0) });
    state = updateDraft(state, 'tarde', STAY.id, { notes: 'Nota' });

    // En el servidor el plan cambió: STAY ya no está en el turno de tarde.
    const fresh = makeDay({ casa: [makeEntry(SIT), makeEntry(DOWN)], tarde: [makeEntry(SIT)] });
    const next = reloadDay(state, fresh);
    expect(next.day).toBe(fresh);
    expect(isEntryDirty(next, 'casa', SIT.id)).toBe(true);
    expect(isEntryDirty(next, 'casa', DOWN.id)).toBe(true);
    expect(isEntryDirty(next, 'tarde', STAY.id)).toBe(false); // la tarjeta ya no existe
    expect(countDirtyEntries(next)).toBe(2);
  });

  it('descarta un borrador que ya coincide con lo guardado', () => {
    let state: DayEditState = initialEditState(fullDay());
    state = updateDraft(state, 'casa', SIT.id, { levelId: levelOf(SIT, 0), score: 3 });
    const fresh = makeDay({
      casa: [makeEntry(SIT, makeLog(SIT, 'casa', { levelId: levelOf(SIT, 0), score: 3 }))],
    });
    expect(hasUnsavedChanges(reloadDay(state, fresh))).toBe(false);
  });
});

describe('recarga tras quitar una puntuación', () => {
  const withSuggestion = (exercise: Exercise, log: ShiftTrainingLog | null, suggested: string) =>
    makeEntry(exercise, log, { suggestedLevelId: suggested });

  it('la recarga recupera el suggestedLevelId del servidor y conserva los borradores ajenos', () => {
    const log = makeLog(SIT, 'manana', { levelId: levelOf(SIT, 0), score: 3 });
    let state = initialEditState(
      makeDay({
        manana: [makeEntry(SIT, log), makeEntry(DOWN)],
        tarde: [makeEntry(SIT), makeEntry(STAY)],
      }),
    );
    state = updateDraft(state, 'manana', DOWN.id, { score: 2 });
    state = updateDraft(state, 'tarde', STAY.id, { notes: 'Pendiente' });

    // 1) DELETE correcto: la tarjeta queda sin puntuar de inmediato.
    state = applyDeletedLog(state, log.id);
    expect(baselineFor(entryOf(state.day, 'manana', SIT)).levelId).toBe('');

    // 2) Mientras llega la recarga, la persona sigue editando otra tarjeta.
    state = updateDraft(state, 'tarde', SIT.id, { score: 1 });

    // 3) Llega el día del servidor, ya con la sugerencia calculada (el nivel intermedio).
    const fresh = makeDay({
      manana: [withSuggestion(SIT, null, levelOf(SIT, 1)), makeEntry(DOWN)],
      tarde: [withSuggestion(SIT, null, levelOf(SIT, 1)), makeEntry(STAY)],
    });
    const next = reloadDay(state, fresh);

    expect(baselineFor(entryOf(next.day, 'manana', SIT)).levelId).toBe(levelOf(SIT, 1));
    // Ningún borrador pendiente se pierde ni se sobrescribe.
    expect(next.drafts[draftKey('manana', DOWN.id)]).toBe(
      state.drafts[draftKey('manana', DOWN.id)],
    );
    expect(next.drafts[draftKey('tarde', STAY.id)]).toBe(state.drafts[draftKey('tarde', STAY.id)]);
    expect(next.drafts[draftKey('tarde', SIT.id)]).toBe(state.drafts[draftKey('tarde', SIT.id)]);
    expect(countDirtyEntries(next)).toBe(3);
  });

  it('la recarga no pisa lo que se escribió en la propia tarjeta mientras tanto', () => {
    const log = makeLog(SIT, 'casa');
    let state = initialEditState(makeDay({ casa: [makeEntry(SIT, log)] }));
    state = applyDeletedLog(state, log.id);
    state = updateDraft(state, 'casa', SIT.id, { levelId: levelOf(SIT, 2), score: 4 });
    const next = reloadDay(state, makeDay({ casa: [withSuggestion(SIT, null, levelOf(SIT, 1))] }));
    expect(draftFor(next.drafts, 'casa', entryOf(next.day, 'casa', SIT))).toEqual({
      levelId: levelOf(SIT, 2),
      score: 4,
      notes: '',
    });
  });

  it('una respuesta de otra fecha (se cambió de día durante la petición) se ignora', () => {
    let state = initialEditState(fullDay());
    state = updateDraft(state, 'casa', SIT.id, { score: 1 });
    const other = { ...fullDay(), date: '2026-11-03' };
    expect(reloadDay(state, other)).toBe(state);
  });
});

describe('plan común y ejercicios retirados', () => {
  const retiredLog = makeLog(RETIRED, 'manana', { score: 2 });
  const shift = makeDay({
    manana: [
      makeEntry(SIT, makeLog(SIT, 'manana')),
      makeEntry(DOWN),
      makeEntry(RETIRED, retiredLog, { planned: false }),
    ],
  }).shifts[1]!;

  it('splitEntries separa el plan de los retirados conservando el orden', () => {
    const { planned, retired } = splitEntries(shift);
    expect(planned.map((e) => e.exercise.id)).toEqual([SIT.id, DOWN.id]);
    expect(retired.map((e) => e.exercise.id)).toEqual([RETIRED.id]);
    expect(retired[0]?.log).toBe(retiredLog);
  });

  it('un turno sin entradas devuelve listas vacías', () => {
    expect(splitEntries(makeDay({}).shifts[0]!)).toEqual({ planned: [], retired: [] });
  });
});

describe('resúmenes', () => {
  it('summarizeShift cuenta puntuados y pendientes solo del plan', () => {
    const shift = makeDay({
      manana: [
        makeEntry(SIT, makeLog(SIT, 'manana', { score: 0 })), // un 0 cuenta como puntuado
        makeEntry(DOWN),
        makeEntry(STAY),
        makeEntry(RETIRED, makeLog(RETIRED, 'manana'), { planned: false }),
      ],
    }).shifts[1]!;
    expect(summarizeShift(shift)).toEqual({ planned: 3, scored: 1, pending: 2, retired: 1 });
  });

  it('un turno vacío tiene todo a cero', () => {
    expect(summarizeShift(makeDay({}).shifts[0]!)).toEqual({
      planned: 0,
      scored: 0,
      pending: 0,
      retired: 0,
    });
  });

  it('summarizeDay suma los turnos activos y no cuenta los desactivados como pendientes', () => {
    const day = makeDay(
      {
        casa: [makeEntry(SIT, makeLog(SIT, 'casa')), makeEntry(DOWN)],
        manana: [makeEntry(SIT, makeLog(SIT, 'manana')), makeEntry(DOWN)],
        tarde: [makeEntry(SIT), makeEntry(DOWN)],
        noche: [makeEntry(SIT, makeLog(SIT, 'noche')), makeEntry(DOWN)],
      },
      { disabled: ['tarde'], legacyLogs: [{ ...makeLog(STAY, 'casa'), shift: null }] },
    );
    const summary = summarizeDay(day);
    expect(summary.planned).toBe(6);
    expect(summary.scored).toBe(3);
    expect(summary.pending).toBe(3);
    expect(summary.legacy).toBe(1);
    // El turno desactivado sí tiene su propio resumen.
    expect(summary.shifts.tarde).toEqual({ planned: 2, scored: 0, pending: 2, retired: 0 });
    expect(summary.shifts.casa.scored).toBe(1);
  });

  it('el resumen cambia al guardar y al quitar una puntuación', () => {
    let state = initialEditState(makeDay({ casa: [makeEntry(SIT), makeEntry(DOWN)] }));
    expect(summarizeDay(state.day).scored).toBe(0);
    const log = makeLog(SIT, 'casa');
    state = applySavedLog(state, log);
    expect(summarizeDay(state.day)).toMatchObject({ scored: 1, pending: 1 });
    state = applyDeletedLog(state, log.id);
    expect(summarizeDay(state.day)).toMatchObject({ scored: 0, pending: 2 });
  });
});
