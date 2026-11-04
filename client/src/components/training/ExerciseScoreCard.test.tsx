// @vitest-environment jsdom
import {
  TRAINING_LOG_NOTES_MAX_LENGTH,
  type Exercise,
  type ShiftTrainingLog,
  type TrainingDayEntry,
} from '@dog-training/shared';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baselineFor, type ExerciseDraft } from '../../lib/trainingDayEdit';
import { ExerciseScoreCard, type ExerciseScoreCardProps } from './ExerciseScoreCard';

afterEach(cleanup);

const STAMP = '2026-11-04T10:00:00.000Z';
const EXERCISE: Exercise = {
  id: '7a1f3b0e-2c0a-4a43-8d57-000000000001',
  scope: 'global',
  name: 'Sentado',
  category: 'obediencia',
  description: null,
  levels: [
    {
      id: '8a1f3b0e-2c0a-4a43-8d57-000000000011',
      difficulty: 'facil',
      instructions: 'Instrucciones fáciles',
      successCriteria: 'Criterio fácil',
    },
    {
      id: '8a1f3b0e-2c0a-4a43-8d57-000000000012',
      difficulty: 'avanzado',
      instructions: 'Instrucciones avanzadas',
      successCriteria: 'Criterio avanzado',
    },
  ],
  createdAt: STAMP,
  updatedAt: STAMP,
};
const EASY = EXERCISE.levels[0]!.id;
const HARD = EXERCISE.levels[1]!.id;

const LOG: ShiftTrainingLog = {
  id: '9c1f3b0e-2c0a-4a43-8d57-000000000001',
  petId: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
  petName: 'Luna',
  exerciseId: EXERCISE.id,
  exerciseName: 'Sentado',
  levelId: EASY,
  difficulty: 'facil',
  shift: 'manana',
  trainedOn: '2026-11-04',
  score: 3,
  notes: 'Bien',
  createdAt: STAMP,
  updatedAt: STAMP,
};

const entryOf = (log: ShiftTrainingLog | null, suggestedLevelId: string | null = null) =>
  ({ exercise: EXERCISE, planned: true, suggestedLevelId, log }) satisfies TrainingDayEntry;

const noop = () => {};

// Tarjeta controlada con el estado mínimo que tendría la pantalla: el borrador vive fuera de la tarjeta.
const Harness = ({
  entry,
  overrides = {},
}: {
  entry: TrainingDayEntry;
  overrides?: Partial<ExerciseScoreCardProps>;
}) => {
  const base = baselineFor(entry);
  const [draft, setDraft] = useState<ExerciseDraft>(base);
  const dirty =
    draft.levelId !== base.levelId ||
    draft.score !== base.score ||
    draft.notes.trim() !== base.notes.trim();
  return (
    <ExerciseScoreCard
      entry={entry}
      draft={draft}
      dirty={dirty}
      canDelete
      onChange={(patch) => setDraft((current) => ({ ...current, ...patch }))}
      onSave={noop}
      onDelete={noop}
      {...overrides}
      onDiscard={() => {
        setDraft(base);
        overrides.onDiscard?.();
      }}
    />
  );
};

const renderCard = (entry: TrainingDayEntry, overrides: Partial<ExerciseScoreCardProps> = {}) =>
  render(<Harness entry={entry} overrides={overrides} />);

const level = () => screen.getByRole('combobox', { name: /Nivel/ }) as HTMLSelectElement;
const notes = () => screen.getByRole('textbox', { name: 'Observaciones' }) as HTMLTextAreaElement;
const saveButton = () => screen.getByRole('button', { name: 'Guardar Sentado' });
const discardButton = () => screen.getByRole('button', { name: 'Descartar cambios de Sentado' });
const removeButton = () => screen.getByRole('button', { name: 'Quitar puntuación de Sentado' });
const scoreRadio = (score: number) =>
  screen.getByRole('radio', { name: new RegExp(`^${score} —`) });

describe('ExerciseScoreCard: contenido', () => {
  it('muestra el ejercicio como una tarjeta con título', () => {
    renderCard(entryOf(null));
    const card = screen.getByRole('article', { name: 'Sentado' });
    expect(within(card).getByRole('heading', { level: 3, name: 'Sentado' })).toBeTruthy();
  });

  it('ofrece los niveles del ejercicio y una opción vacía', () => {
    renderCard(entryOf(null));
    const options = within(level())
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['Selecciona un nivel', 'Fácil', 'Avanzado']);
  });

  it('sin registro ni sugerencia: sin nivel, sin puntuación y sin observaciones', () => {
    renderCard(entryOf(null));
    expect(level().value).toBe('');
    for (const score of [0, 1, 2, 3, 4])
      expect((scoreRadio(score) as HTMLInputElement).checked).toBe(false);
    expect(notes().value).toBe('');
    expect(screen.getByText('Sin puntuar')).toBeTruthy();
  });

  it('con sugerencia: el nivel viene preseleccionado pero la puntuación no', () => {
    renderCard(entryOf(null, HARD));
    expect(level().value).toBe(HARD);
    for (const score of [0, 1, 2, 3, 4])
      expect((scoreRadio(score) as HTMLInputElement).checked).toBe(false);
  });

  it('con registro: muestra nivel, puntuación y observaciones guardados', () => {
    renderCard(entryOf(LOG));
    expect(level().value).toBe(EASY);
    expect((scoreRadio(3) as HTMLInputElement).checked).toBe(true);
    expect(notes().value).toBe('Bien');
    expect(screen.getByText('Puntuación guardada')).toBeTruthy();
  });

  it('un 0 guardado aparece marcado', () => {
    renderCard(entryOf({ ...LOG, score: 0 }));
    expect((scoreRadio(0) as HTMLInputElement).checked).toBe(true);
  });
});

describe('ExerciseScoreCard: apartados desplegables', () => {
  it('son <details> cerrados con resumen enfocable', () => {
    renderCard(entryOf(LOG));
    const summaries = screen.getAllByText(/^(Instrucciones|Criterio de éxito)$/);
    expect(summaries).toHaveLength(2);
    for (const summary of summaries) {
      expect(summary.tagName).toBe('SUMMARY');
      expect((summary.parentElement as HTMLDetailsElement).open).toBe(false);
    }
  });

  it('muestran las instrucciones y el criterio del nivel elegido', () => {
    renderCard(entryOf(LOG));
    expect(screen.getByText('Instrucciones fáciles')).toBeTruthy();
    expect(screen.getByText('Criterio fácil')).toBeTruthy();
    fireEvent.change(level(), { target: { value: HARD } });
    expect(screen.getByText('Instrucciones avanzadas')).toBeTruthy();
    expect(screen.getByText('Criterio avanzado')).toBeTruthy();
    expect(screen.queryByText('Instrucciones fáciles')).toBeNull();
  });

  it('sin nivel indican que hay que elegirlo', () => {
    renderCard(entryOf(null));
    expect(screen.getByText('Selecciona un nivel para ver las instrucciones.')).toBeTruthy();
    expect(screen.getByText('Selecciona un nivel para ver el criterio de éxito.')).toBeTruthy();
  });

  it('se abren al activar el resumen', () => {
    renderCard(entryOf(LOG));
    const details = screen.getByText('Instrucciones').parentElement as HTMLDetailsElement;
    fireEvent.click(screen.getByText('Instrucciones'));
    expect(details.open).toBe(true);
  });
});

describe('ExerciseScoreCard: edición', () => {
  it('cambiar el nivel avisa con onChange y se refleja', () => {
    const onChange = vi.fn();
    renderCard(entryOf(null), { onChange });
    fireEvent.change(level(), { target: { value: HARD } });
    expect(onChange).toHaveBeenCalledWith({ levelId: HARD });
  });

  it('elegir una puntuación avisa con onChange, incluido el 0', () => {
    const onChange = vi.fn();
    renderCard(entryOf(null), { onChange });
    fireEvent.click(scoreRadio(0));
    expect(onChange).toHaveBeenLastCalledWith({ score: 0 });
    fireEvent.click(scoreRadio(4));
    expect(onChange).toHaveBeenLastCalledWith({ score: 4 });
  });

  it('escribir observaciones avisa con onChange', () => {
    const onChange = vi.fn();
    renderCard(entryOf(null), { onChange });
    fireEvent.change(notes(), { target: { value: 'Muy atento' } });
    expect(onChange).toHaveBeenCalledWith({ notes: 'Muy atento' });
  });

  it('el contador de caracteres solo aparece con texto', () => {
    renderCard(entryOf(null));
    expect(screen.queryByText(/caracteres/)).toBeNull();
    fireEvent.change(notes(), { target: { value: 'Hola' } });
    expect(screen.getByText(`4/${TRAINING_LOG_NOTES_MAX_LENGTH} caracteres`)).toBeTruthy();
    expect(notes().getAttribute('aria-describedby')).toContain('-notes-hint');
  });

  it('el contador cuenta caracteres Unicode y no cuenta los espacios de los extremos', () => {
    renderCard(entryOf(null));
    fireEvent.change(notes(), { target: { value: '  😀😀  ' } });
    expect(screen.getByText(`2/${TRAINING_LOG_NOTES_MAX_LENGTH} caracteres`)).toBeTruthy();
  });

  it('pasarse del máximo muestra un error asociado y bloquea guardar', () => {
    renderCard(entryOf(LOG));
    fireEvent.change(notes(), { target: { value: 'a'.repeat(TRAINING_LOG_NOTES_MAX_LENGTH + 1) } });
    const message = screen.getByText(/no pueden superar/);
    expect(notes().getAttribute('aria-invalid')).toBe('true');
    expect(notes().getAttribute('aria-describedby')).toContain(message.id);
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('ExerciseScoreCard: guardar', () => {
  it('deshabilitado sin cambios', () => {
    renderCard(entryOf(LOG));
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    expect((discardButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it('deshabilitado con cambios incompletos y con avisos de lo que falta', () => {
    renderCard(entryOf(null));
    fireEvent.change(notes(), { target: { value: 'Solo una nota' } });
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Selecciona un nivel', { selector: 'p' })).toBeTruthy();
    expect(screen.getByText('Selecciona una puntuación')).toBeTruthy();
    expect(level().getAttribute('aria-invalid')).toBe('true');
  });

  it('sin tocar nada no se muestran errores de campos vacíos', () => {
    renderCard(entryOf(null));
    expect(screen.queryByText('Selecciona una puntuación')).toBeNull();
    expect(level().getAttribute('aria-invalid')).toBeNull();
  });

  it('habilitado con cambios válidos; llama a onSave una vez', () => {
    const onSave = vi.fn();
    renderCard(entryOf(null, EASY), { onSave });
    fireEvent.click(scoreRadio(0)); // el 0 es válido
    expect((saveButton() as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText('Cambios sin guardar')).toBeTruthy();
    fireEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('cambiar la puntuación de un registro guardado habilita guardar', () => {
    renderCard(entryOf(LOG));
    fireEvent.click(scoreRadio(4));
    expect((saveButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it('el nombre accesible de los botones incluye el ejercicio', () => {
    renderCard(entryOf(LOG));
    expect(saveButton().textContent).toBe('Guardar');
    expect(discardButton().textContent).toBe('Descartar');
    expect(removeButton().textContent).toBe('Quitar puntuación');
  });
});

describe('ExerciseScoreCard: descartar', () => {
  it('restaura los valores iniciales', () => {
    const onDiscard = vi.fn();
    renderCard(entryOf(LOG, null), { onDiscard });
    fireEvent.change(level(), { target: { value: HARD } });
    fireEvent.click(scoreRadio(1));
    fireEvent.change(notes(), { target: { value: 'Otro texto' } });
    expect(level().value).toBe(HARD);
    fireEvent.click(discardButton());
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(level().value).toBe(EASY);
    expect((scoreRadio(3) as HTMLInputElement).checked).toBe(true);
    expect(notes().value).toBe('Bien');
    expect((discardButton() as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('ExerciseScoreCard: quitar puntuación', () => {
  it('no existe sin registro guardado', () => {
    renderCard(entryOf(null));
    expect(screen.queryByRole('button', { name: /Quitar puntuación/ })).toBeNull();
  });

  it('no existe si no se puede eliminar (canDelete false)', () => {
    renderCard(entryOf(LOG), { canDelete: false });
    expect(screen.queryByRole('button', { name: /Quitar puntuación/ })).toBeNull();
  });

  it('pide confirmación y no elimina todavía', () => {
    const onDelete = vi.fn();
    renderCard(entryOf(LOG), { onDelete });
    fireEvent.click(removeButton());
    const group = screen.getByRole('group', { name: /¿Quitar la puntuación de «Sentado»\?/ });
    expect(within(group).getByRole('button', { name: 'Cancelar' })).toBeTruthy();
    expect(removeButton().getAttribute('aria-expanded')).toBe('true');
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('el foco entra en la opción segura (Cancelar)', () => {
    renderCard(entryOf(LOG));
    fireEvent.click(removeButton());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }));
  });

  it('cancelar cierra la confirmación, devuelve el foco y no elimina', () => {
    const onDelete = vi.fn();
    renderCard(entryOf(LOG), { onDelete });
    fireEvent.click(removeButton());
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('group', { name: /¿Quitar/ })).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(removeButton());
    expect(removeButton().getAttribute('aria-expanded')).toBe('false');
  });

  it('confirmar llama a onDelete una vez y cierra la confirmación', () => {
    const onDelete = vi.fn();
    renderCard(entryOf(LOG), { onDelete });
    fireEvent.click(removeButton());
    fireEvent.click(screen.getByRole('button', { name: 'Sí, quitar puntuación' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('group', { name: /¿Quitar/ })).toBeNull();
  });

  it('avisa de que los cambios sin guardar también se descartan', () => {
    renderCard(entryOf(LOG));
    fireEvent.click(removeButton());
    expect(screen.queryByText(/cambios sin guardar de esta tarjeta/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(scoreRadio(1));
    fireEvent.click(removeButton());
    expect(screen.getByText(/cambios sin guardar de esta tarjeta/)).toBeTruthy();
  });
});

describe('ExerciseScoreCard: guardando y quitando', () => {
  it('mientras guarda: todo bloqueado, texto de progreso y sin envíos duplicados', () => {
    const onSave = vi.fn();
    const onDelete = vi.fn();
    renderCard(entryOf(LOG), { status: 'saving', dirty: true, onSave, onDelete });
    const save = screen.getByRole('button', { name: 'Guardar Sentado' }) as HTMLButtonElement;
    expect(save.textContent).toBe('Guardando…');
    expect(save.disabled).toBe(true);
    expect((discardButton() as HTMLButtonElement).disabled).toBe(true);
    expect((removeButton() as HTMLButtonElement).disabled).toBe(true);
    expect(level().disabled).toBe(true);
    expect(notes().disabled).toBe(true);
    expect((scoreRadio(3) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(save);
    fireEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('article').getAttribute('aria-busy')).toBe('true');
  });

  it('mientras quita: bloqueado y con texto de progreso', () => {
    renderCard(entryOf(LOG), { status: 'deleting' });
    expect(removeButton().textContent).toBe('Quitando…');
    expect((removeButton() as HTMLButtonElement).disabled).toBe(true);
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it('un doble clic rápido en Guardar con cambios válidos solo llama una vez si el padre bloquea', () => {
    const onSave = vi.fn();
    const Parent = () => {
      const [status, setStatus] = useState<'idle' | 'saving'>('idle');
      return (
        <Harness
          entry={entryOf(LOG)}
          overrides={{
            status,
            dirty: true,
            onSave: () => {
              onSave();
              setStatus('saving');
            },
          }}
        />
      );
    };
    render(<Parent />);
    fireEvent.click(saveButton());
    fireEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});

describe('ExerciseScoreCard: errores', () => {
  it('muestra el error del padre como alerta y conserva los valores del borrador', () => {
    renderCard(entryOf(LOG), { error: 'No se ha podido guardar. Inténtalo de nuevo.' });
    expect(screen.getByRole('alert').textContent).toBe(
      'No se ha podido guardar. Inténtalo de nuevo.',
    );
    expect((scoreRadio(3) as HTMLInputElement).checked).toBe(true);
  });

  it('sin error no hay alerta', () => {
    renderCard(entryOf(LOG));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('ExerciseScoreCard: accesibilidad básica', () => {
  it('todos los controles tienen nombre accesible', () => {
    renderCard(entryOf(LOG));
    expect(level()).toBeTruthy();
    expect(notes()).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Puntuación *' })).toBeTruthy();
    for (const button of screen.getAllByRole('button')) {
      expect(button.getAttribute('aria-label') ?? button.textContent).toBeTruthy();
    }
  });

  it('dos tarjetas no comparten identificadores', () => {
    render(
      <>
        <Harness entry={entryOf(LOG)} />
        <Harness entry={entryOf(null)} />
      </>,
    );
    const ids = Array.from(document.querySelectorAll('[id]')).map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(
      new Set(screen.getAllByRole('radio').map((r) => (r as HTMLInputElement).name)).size,
    ).toBe(2);
  });

  it('el estado se comunica con texto', () => {
    renderCard(entryOf(LOG));
    expect(screen.getByText('Puntuación guardada')).toBeTruthy();
    fireEvent.click(scoreRadio(1));
    expect(screen.getByText('Cambios sin guardar')).toBeTruthy();
  });
});
