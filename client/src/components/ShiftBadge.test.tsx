// @vitest-environment jsdom
import { TRAINING_SHIFTS, TRAINING_SHIFT_LABELS } from '@dog-training/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LogShiftBadge, ShiftBadge } from './ShiftBadge';

afterEach(cleanup);

describe('ShiftBadge', () => {
  it.each(TRAINING_SHIFTS)('muestra la etiqueta compartida del turno «%s»', (shift) => {
    render(<ShiftBadge shift={shift} />);
    expect(screen.getByText(TRAINING_SHIFT_LABELS[shift])).toBeTruthy();
  });

  it('los cuatro turnos se leen como Casa, Mañana, Tarde y Noche', () => {
    expect(TRAINING_SHIFTS.map((shift) => TRAINING_SHIFT_LABELS[shift])).toEqual([
      'Casa',
      'Mañana',
      'Tarde',
      'Noche',
    ]);
  });

  it('el significado lo da el texto, no solo el color, y cada turno tiene un estilo propio', () => {
    const classes = new Set<string>();
    for (const shift of TRAINING_SHIFTS) {
      const { unmount } = render(<ShiftBadge shift={shift} />);
      const badge = screen.getByText(TRAINING_SHIFT_LABELS[shift]);
      expect(badge.textContent?.trim()).not.toBe('');
      classes.add(badge.className);
      unmount();
    }
    expect(classes.size).toBe(TRAINING_SHIFTS.length);
  });
});

describe('LogShiftBadge', () => {
  it.each(TRAINING_SHIFTS)('un registro del turno «%s» muestra ese turno', (shift) => {
    render(<LogShiftBadge shift={shift} />);
    expect(screen.getByText(TRAINING_SHIFT_LABELS[shift])).toBeTruthy();
    expect(screen.queryByText('Sin turno')).toBeNull();
  });

  it('un registro sin turno (null) muestra «Sin turno», una etiqueta propia de la interfaz', () => {
    render(<LogShiftBadge shift={null} />);
    expect(screen.getByText('Sin turno')).toBeTruthy();
    for (const shift of TRAINING_SHIFTS) {
      expect(screen.queryByText(TRAINING_SHIFT_LABELS[shift])).toBeNull();
    }
  });
});
