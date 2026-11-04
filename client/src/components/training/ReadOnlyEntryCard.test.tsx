// @vitest-environment jsdom
import type { Exercise, ShiftTrainingLog, TrainingDayEntry } from '@dog-training/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyEntryCard } from './ReadOnlyEntryCard';

afterEach(cleanup);

const STAMP = '2026-11-04T10:00:00.000Z';
const EXERCISE: Exercise = {
  id: '7a1f3b0e-2c0a-4a43-8d57-000000000004',
  scope: 'global',
  name: 'Junto',
  category: 'correa',
  description: null,
  levels: [
    {
      id: '8a1f3b0e-2c0a-4a43-8d57-000000000041',
      difficulty: 'intermedio',
      instructions: 'No debe verse',
      successCriteria: 'No debe verse',
    },
  ],
  createdAt: STAMP,
  updatedAt: STAMP,
};

const LOG: ShiftTrainingLog = {
  id: '9c1f3b0e-2c0a-4a43-8d57-000000000004',
  petId: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
  petName: 'Luna',
  exerciseId: EXERCISE.id,
  exerciseName: 'Junto',
  levelId: EXERCISE.levels[0]!.id,
  difficulty: 'intermedio',
  shift: 'tarde',
  trainedOn: '2026-11-04',
  score: 2,
  notes: 'Se distrajo con otro perro',
  createdAt: STAMP,
  updatedAt: STAMP,
};

const entry = (log: ShiftTrainingLog | null): TrainingDayEntry => ({
  exercise: EXERCISE,
  planned: false,
  suggestedLevelId: null,
  log,
});

describe('ReadOnlyEntryCard', () => {
  it('muestra el ejercicio, el nivel, la puntuación y las observaciones registrados', () => {
    render(<ReadOnlyEntryCard entry={entry(LOG)} />);
    expect(screen.getByRole('article', { name: 'Junto' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 3, name: 'Junto' })).toBeTruthy();
    expect(screen.getByText('Nivel intermedio')).toBeTruthy();
    expect(screen.getByText(/2 de 4/)).toBeTruthy();
    expect(screen.getByText(/Necesita ayuda parcial/)).toBeTruthy();
    expect(screen.getByText('Se distrajo con otro perro')).toBeTruthy();
  });

  it('muestra los datos como lista de términos y descripciones', () => {
    const { container } = render(<ReadOnlyEntryCard entry={entry(LOG)} />);
    const terms = Array.from(container.querySelectorAll('dt')).map((dt) => dt.textContent);
    expect(terms).toEqual(['Nivel', 'Puntuación', 'Observaciones']);
  });

  it('se identifica con texto como ejercicio fuera del plan actual', () => {
    render(<ReadOnlyEntryCard entry={entry(LOG)} />);
    expect(screen.getByText('Fuera del plan actual')).toBeTruthy();
  });

  it('un 0 se muestra como 0 de 4', () => {
    render(<ReadOnlyEntryCard entry={entry({ ...LOG, score: 0 })} />);
    expect(screen.getByText(/0 de 4/)).toBeTruthy();
  });

  it('sin observaciones no muestra ese apartado', () => {
    const { container } = render(<ReadOnlyEntryCard entry={entry({ ...LOG, notes: null })} />);
    expect(screen.queryByText('Observaciones')).toBeNull();
    expect(container.querySelectorAll('dt')).toHaveLength(2);
  });

  it('observaciones vacías tampoco se muestran', () => {
    render(<ReadOnlyEntryCard entry={entry({ ...LOG, notes: '' })} />);
    expect(screen.queryByText('Observaciones')).toBeNull();
  });

  it('no tiene controles de edición, guardado ni borrado', () => {
    const { container } = render(<ReadOnlyEntryCard entry={entry(LOG)} />);
    expect(container.querySelectorAll('input, select, textarea, details')).toHaveLength(0);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByText(/Guardar|Descartar|Quitar|Eliminar|Borrar/)).toBeNull();
  });

  it('con onViewHistory ofrece un único botón, que avisa al pulsarlo', () => {
    const onViewHistory = vi.fn();
    render(<ReadOnlyEntryCard entry={entry(LOG)} onViewHistory={onViewHistory} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toBe('Ver en Historial');
    fireEvent.click(screen.getByRole('button', { name: 'Ver Junto en el Historial' }));
    expect(onViewHistory).toHaveBeenCalledTimes(1);
  });

  it('el botón de Historial sigue sin permitir editar ni borrar', () => {
    render(<ReadOnlyEntryCard entry={entry(LOG)} onViewHistory={() => {}} />);
    expect(screen.queryByText(/Guardar|Descartar|Quitar|Eliminar|Borrar/)).toBeNull();
  });

  it('sin registro no pinta nada', () => {
    const { container } = render(<ReadOnlyEntryCard entry={entry(null)} />);
    expect(container.innerHTML).toBe('');
  });

  it('no muestra las instrucciones del ejercicio', () => {
    render(<ReadOnlyEntryCard entry={entry(LOG)} />);
    expect(screen.queryByText('No debe verse')).toBeNull();
  });
});
