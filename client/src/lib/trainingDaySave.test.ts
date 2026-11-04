import {
  TRAINING_SHIFTS,
  type Exercise,
  type ShiftTrainingLog,
  type TrainingDay,
  type TrainingDayEntry,
  type TrainingShift,
} from '@dog-training/shared';
import { describe, expect, it } from 'vitest';
import {
  baselineFor,
  countDirtyEntries,
  draftFor,
  draftKey,
  findEntry,
  initialEditState,
  isEntryDirty,
  updateDraft,
} from './trainingDayEdit';
import {
  applySavedLogKeepingNewerDraft,
  hasEditableChanges,
  pruneUneditableDrafts,
} from './trainingDaySave';

const STAMP = '2026-11-04T10:00:00.000Z';
const exercise = (n: number, name: string): Exercise => ({
  id: `7a1f3b0e-2c0a-4a43-8d57-${String(n).padStart(12, '0')}`,
  scope: 'global',
  name,
  category: 'obediencia',
  description: null,
  levels: [0, 1].map((i) => ({
    id: `8a1f3b0e-2c0a-4a43-8d57-${String(n * 10 + i).padStart(12, '0')}`,
    difficulty: i === 0 ? ('facil' as const) : ('avanzado' as const),
    instructions: 'i',
    successCriteria: 'c',
  })),
  createdAt: STAMP,
  updatedAt: STAMP,
});
const SIT = exercise(1, 'Sentado');
const DOWN = exercise(2, 'Tumbado');
const RETIRED = exercise(3, 'Junto');

const logFor = (ex: Exercise, shift: TrainingShift, o: Partial<ShiftTrainingLog> = {}) =>
  ({
    id: `9c1f3b0e-2c0a-4a43-8d57-${ex.id.slice(-12)}`,
    petId: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
    petName: 'Luna',
    exerciseId: ex.id,
    exerciseName: ex.name,
    levelId: ex.levels[0]!.id,
    difficulty: 'facil',
    shift,
    trainedOn: '2026-11-04',
    score: 3,
    notes: null,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...o,
  }) satisfies ShiftTrainingLog;

const entry = (ex: Exercise, planned = true, log: ShiftTrainingLog | null = null) =>
  ({ exercise: ex, planned, suggestedLevelId: null, log }) satisfies TrainingDayEntry;

const dayOf = (disabled: TrainingShift[] = []): TrainingDay => ({
  date: '2026-11-04',
  shifts: TRAINING_SHIFTS.map((shift) => ({
    shift,
    enabled: !disabled.includes(shift),
    entries: [entry(SIT), entry(DOWN)],
  })),
  legacyLogs: [],
});

const L0 = SIT.levels[0]!.id;
const L1 = SIT.levels[1]!.id;

describe('applySavedLogKeepingNewerDraft', () => {
  it('si el borrador es lo enviado, desaparece y el registro pasa a ser la base', () => {
    let state = initialEditState(dayOf());
    state = updateDraft(state, 'casa', SIT.id, { levelId: L0, score: 3, notes: 'Ok' });
    const saved = logFor(SIT, 'casa', { score: 3, notes: 'Ok' });
    const next = applySavedLogKeepingNewerDraft(state, saved);
    expect(findEntry(next.day, 'casa', SIT.id)?.log).toBe(saved);
    expect(isEntryDirty(next, 'casa', SIT.id)).toBe(false);
  });

  it('conserva los cambios hechos DESPUÉS de enviar la petición', () => {
    let state = initialEditState(dayOf());
    state = updateDraft(state, 'casa', SIT.id, { levelId: L0, score: 3 }); // lo que se envía
    // Mientras la petición está en vuelo, la persona sigue editando la misma tarjeta.
    state = updateDraft(state, 'casa', SIT.id, { score: 1, notes: 'Cambié de idea' });
    const next = applySavedLogKeepingNewerDraft(state, logFor(SIT, 'casa', { score: 3 }));
    expect(findEntry(next.day, 'casa', SIT.id)?.log?.score).toBe(3);
    expect(isEntryDirty(next, 'casa', SIT.id)).toBe(true);
    expect(draftFor(next.drafts, 'casa', findEntry(next.day, 'casa', SIT.id)!)).toEqual({
      levelId: L0,
      score: 1,
      notes: 'Cambié de idea',
    });
  });

  it('si la persona volvió a los valores enviados, el borrador desaparece', () => {
    let state = initialEditState(dayOf());
    state = updateDraft(state, 'casa', SIT.id, { levelId: L0, score: 3 });
    state = updateDraft(state, 'casa', SIT.id, { score: 2 });
    state = updateDraft(state, 'casa', SIT.id, { score: 3 });
    const next = applySavedLogKeepingNewerDraft(state, logFor(SIT, 'casa', { score: 3 }));
    expect(isEntryDirty(next, 'casa', SIT.id)).toBe(false);
  });

  it('solo cambiar espacios al final de las observaciones no cuenta como cambio nuevo', () => {
    let state = initialEditState(dayOf());
    state = updateDraft(state, 'casa', SIT.id, { levelId: L0, score: 3, notes: 'Ok' });
    state = updateDraft(state, 'casa', SIT.id, { notes: 'Ok   ' });
    const next = applySavedLogKeepingNewerDraft(state, logFor(SIT, 'casa', { notes: 'Ok' }));
    expect(isEntryDirty(next, 'casa', SIT.id)).toBe(false);
  });

  it('no toca los borradores de otros ejercicios ni de otros turnos', () => {
    let state = initialEditState(dayOf());
    state = updateDraft(state, 'casa', SIT.id, { levelId: L0, score: 3 });
    state = updateDraft(state, 'casa', DOWN.id, { score: 1 });
    state = updateDraft(state, 'noche', SIT.id, { score: 4 });
    const next = applySavedLogKeepingNewerDraft(state, logFor(SIT, 'casa'));
    for (const [shift, ex] of [
      ['casa', DOWN],
      ['noche', SIT],
    ] as const) {
      const key = draftKey(shift, ex.id);
      expect(next.drafts[key]).toBe(state.drafts[key]);
    }
    expect(countDirtyEntries(next)).toBe(2);
  });

  it('dos guardados de tarjetas distintas aplicados en cualquier orden dan el mismo resultado', () => {
    let state = initialEditState(dayOf());
    state = updateDraft(state, 'casa', SIT.id, { levelId: L0, score: 3 });
    state = updateDraft(state, 'manana', DOWN.id, { levelId: DOWN.levels[0]!.id, score: 2 });
    const a = logFor(SIT, 'casa', { score: 3 });
    const b = logFor(DOWN, 'manana', { score: 2, levelId: DOWN.levels[0]!.id });
    const ab = applySavedLogKeepingNewerDraft(applySavedLogKeepingNewerDraft(state, a), b);
    const ba = applySavedLogKeepingNewerDraft(applySavedLogKeepingNewerDraft(state, b), a);
    expect(ab).toEqual(ba);
    expect(countDirtyEntries(ab)).toBe(0);
    expect(findEntry(ab.day, 'casa', SIT.id)?.log).toBe(a);
    expect(findEntry(ab.day, 'manana', DOWN.id)?.log).toBe(b);
  });

  it('una tarjeta con borrador distinto de otra que se guarda a la vez conserva el suyo', () => {
    let state = initialEditState(dayOf());
    state = updateDraft(state, 'casa', SIT.id, { levelId: L1, score: 4 });
    state = updateDraft(state, 'tarde', DOWN.id, { score: 0 });
    const next = applySavedLogKeepingNewerDraft(
      state,
      logFor(SIT, 'casa', { levelId: L1, difficulty: 'avanzado', score: 4 }),
    );
    expect(isEntryDirty(next, 'tarde', DOWN.id)).toBe(true);
    expect(baselineFor(findEntry(next.day, 'casa', SIT.id)!)).toMatchObject({
      levelId: L1,
      score: 4,
    });
  });

  it('un registro sin tarjeta en el día no cambia nada', () => {
    const state = updateDraft(initialEditState(dayOf()), 'casa', SIT.id, { score: 1 });
    expect(applySavedLogKeepingNewerDraft(state, logFor(RETIRED, 'casa'))).toBe(state);
  });

  it('no muta el estado anterior', () => {
    let state = initialEditState(dayOf());
    state = updateDraft(state, 'casa', SIT.id, { levelId: L0, score: 3 });
    const snapshot = JSON.stringify(state);
    applySavedLogKeepingNewerDraft(state, logFor(SIT, 'casa'));
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});

describe('hasEditableChanges y pruneUneditableDrafts', () => {
  it('sin borradores no hay cambios', () => {
    expect(hasEditableChanges(initialEditState(dayOf()))).toBe(false);
  });

  it('un borrador de una tarjeta editable cuenta', () => {
    expect(
      hasEditableChanges(updateDraft(initialEditState(dayOf()), 'casa', SIT.id, { score: 1 })),
    ).toBe(true);
  });

  it('un borrador que ya no es editable no cuenta y se puede podar', () => {
    let state = initialEditState(dayOf());
    state = updateDraft(state, 'casa', SIT.id, { score: 1 });
    state = updateDraft(state, 'tarde', DOWN.id, { score: 2 });
    // Tras recargar, el turno de casa está desactivado y DOWN de tarde está retirado del plan.
    const reloaded: DayStateLike = {
      ...state,
      day: {
        ...state.day,
        shifts: state.day.shifts.map((s) =>
          s.shift === 'casa'
            ? { ...s, enabled: false }
            : s.shift === 'tarde'
              ? { ...s, entries: [entry(SIT), entry(DOWN, false, logFor(DOWN, 'tarde'))] }
              : s,
        ),
      },
    };
    expect(hasEditableChanges(reloaded)).toBe(false);
    const pruned = pruneUneditableDrafts(reloaded);
    expect(pruned.discarded).toBe(2);
    expect(Object.keys(pruned.state.drafts)).toEqual([]);
  });

  it('solo poda lo no editable y conserva el resto', () => {
    let state = initialEditState(dayOf(['casa']));
    state = {
      ...state,
      drafts: {
        ...updateDraft(initialEditState(dayOf()), 'tarde', SIT.id, { score: 1 }).drafts,
        [draftKey('casa', SIT.id)]: { levelId: L0, score: 2 as const, notes: '' },
      },
    };
    const pruned = pruneUneditableDrafts(state);
    expect(pruned.discarded).toBe(1);
    expect(Object.keys(pruned.state.drafts)).toEqual([draftKey('tarde', SIT.id)]);
    expect(hasEditableChanges(pruned.state)).toBe(true);
  });

  it('un borrador de una tarjeta que ya no existe se poda', () => {
    const state = initialEditState(dayOf());
    const orphan = {
      ...state,
      drafts: { [draftKey('casa', RETIRED.id)]: { levelId: '', score: 1 as const, notes: '' } },
    };
    expect(hasEditableChanges(orphan)).toBe(false);
    expect(pruneUneditableDrafts(orphan).discarded).toBe(1);
  });

  it('sin nada que podar devuelve el mismo estado', () => {
    const state = updateDraft(initialEditState(dayOf()), 'casa', SIT.id, { score: 1 });
    const pruned = pruneUneditableDrafts(state);
    expect(pruned.state).toBe(state);
    expect(pruned.discarded).toBe(0);
  });
});

describe('fecha fuera del intervalo de registro (dateEditable = false)', () => {
  const dirty = () =>
    updateDraft(
      updateDraft(initialEditState(dayOf()), 'casa', SIT.id, { score: 1 }),
      'tarde',
      DOWN.id,
      { score: 2 },
    );

  it('por defecto la fecha se considera editable (no cambia el comportamiento anterior)', () => {
    const state = dirty();
    expect(hasEditableChanges(state)).toBe(true);
    expect(pruneUneditableDrafts(state)).toEqual({ state, discarded: 0 });
  });

  it('ningún borrador cuenta como cambio editable: no debe bloquear la navegación', () => {
    expect(hasEditableChanges(dirty(), true)).toBe(true);
    expect(hasEditableChanges(dirty(), false)).toBe(false);
  });

  it('descarta todos los borradores y dice cuántos', () => {
    const pruned = pruneUneditableDrafts(dirty(), false);
    expect(pruned.discarded).toBe(2);
    expect(pruned.state.drafts).toEqual({});
  });

  it('no toca el día ni los registros guardados', () => {
    const state = dirty();
    expect(pruneUneditableDrafts(state, false).state.day).toBe(state.day);
  });

  it('sin borradores devuelve el mismo estado', () => {
    const state = initialEditState(dayOf());
    const pruned = pruneUneditableDrafts(state, false);
    expect(pruned.state).toBe(state);
    expect(pruned.discarded).toBe(0);
  });
});

type DayStateLike = ReturnType<typeof initialEditState>;
