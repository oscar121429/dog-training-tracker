// @vitest-environment jsdom
import {
  TRAINING_SHIFTS,
  TRAINING_SHIFT_LABELS,
  type TrainingPlanShift,
} from '@dog-training/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShiftToggles } from './ShiftToggles';

afterEach(cleanup);

const shiftsWith = (disabled: readonly string[] = []): TrainingPlanShift[] =>
  TRAINING_SHIFTS.map((shift) => ({ shift, enabled: !disabled.includes(shift) }));

const states = () =>
  screen.getAllByRole('switch').map((el) => [el.textContent, el.getAttribute('aria-checked')]);

describe('ShiftToggles', () => {
  it('muestra los cuatro turnos en orden fijo: Casa, Mañana, Tarde y Noche', () => {
    render(<ShiftToggles shifts={shiftsWith()} onChange={() => {}} />);
    const names = screen
      .getAllByRole('switch')
      .map((el) => el.getAttribute('aria-labelledby'))
      .map((id) => document.getElementById(id ?? '')?.textContent);
    expect(names).toEqual(TRAINING_SHIFTS.map((shift) => TRAINING_SHIFT_LABELS[shift]));
    expect(names).toEqual(['Casa', 'Mañana', 'Tarde', 'Noche']);
  });

  it('mantiene el orden aunque `shifts` llegue desordenado', () => {
    render(<ShiftToggles shifts={[...shiftsWith(['casa'])].reverse()} onChange={() => {}} />);
    expect(states()).toEqual([
      ['CasaDesactivado', 'false'],
      ['MañanaActivado', 'true'],
      ['TardeActivado', 'true'],
      ['NocheActivado', 'true'],
    ]);
  });

  it('muestra el estado inicial de cada turno', () => {
    render(<ShiftToggles shifts={shiftsWith(['manana', 'noche'])} onChange={() => {}} />);
    expect(states()).toEqual([
      ['CasaActivado', 'true'],
      ['MañanaDesactivado', 'false'],
      ['TardeActivado', 'true'],
      ['NocheDesactivado', 'false'],
    ]);
  });

  it('un turno ausente de `shifts` se muestra activado y siguen apareciendo los cuatro', () => {
    render(<ShiftToggles shifts={[{ shift: 'tarde', enabled: false }]} onChange={() => {}} />);
    expect(screen.getAllByRole('switch').map((el) => el.getAttribute('aria-checked'))).toEqual([
      'true',
      'true',
      'false',
      'true',
    ]);
  });

  it.each(TRAINING_SHIFTS)('cambiar «%s» notifica ese turno y el nuevo estado', (shift) => {
    const onChange = vi.fn();
    render(<ShiftToggles shifts={shiftsWith()} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch', { name: TRAINING_SHIFT_LABELS[shift] }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(shift, false);
  });

  it('activar un turno desactivado notifica true', () => {
    const onChange = vi.fn();
    render(<ShiftToggles shifts={shiftsWith(['tarde'])} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Tarde' }));
    expect(onChange).toHaveBeenCalledWith('tarde', true);
  });

  it('los otros tres estados permanecen intactos al cambiar uno (el padre actualiza solo ese)', () => {
    const initial = shiftsWith(['noche']);
    const apply = (list: TrainingPlanShift[], shift: string, enabled: boolean) =>
      list.map((s) => (s.shift === shift ? { ...s, enabled } : s));
    const onChange = vi.fn();
    const { rerender } = render(<ShiftToggles shifts={initial} onChange={onChange} />);

    fireEvent.click(screen.getByRole('switch', { name: 'Mañana' }));
    const [shift, enabled] = onChange.mock.calls[0] as [string, boolean];
    rerender(<ShiftToggles shifts={apply(initial, shift, enabled)} onChange={onChange} />);

    expect(screen.getAllByRole('switch').map((el) => el.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'true',
      'false',
    ]);
    // Solo se notificó un cambio, el del turno pulsado.
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('no modifica los datos originales', () => {
    const shifts = Object.freeze(shiftsWith(['casa']).map((s) => Object.freeze(s)));
    const snapshot = JSON.stringify(shifts);
    render(<ShiftToggles shifts={shifts} onChange={() => {}} />);
    for (const el of screen.getAllByRole('switch')) fireEvent.click(el);
    expect(JSON.stringify(shifts)).toBe(snapshot);
  });

  it('`disabled` bloquea los cuatro interruptores y no notifica', () => {
    const onChange = vi.fn();
    render(<ShiftToggles shifts={shiftsWith()} onChange={onChange} disabled />);
    const switches = screen.getAllByRole('switch') as HTMLButtonElement[];
    expect(switches).toHaveLength(4);
    expect(switches.every((el) => el.disabled)).toBe(true);
    for (const el of switches) fireEvent.click(el);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('por defecto los interruptores están habilitados', () => {
    render(<ShiftToggles shifts={shiftsWith()} onChange={() => {}} />);
    expect((screen.getAllByRole('switch') as HTMLButtonElement[]).some((el) => el.disabled)).toBe(
      false,
    );
  });

  it('muestra el texto informativo', () => {
    render(<ShiftToggles shifts={shiftsWith()} onChange={() => {}} />);
    expect(
      screen.getByText('Desactivar un turno no elimina sus ejercicios ni sus puntuaciones'),
    ).toBeTruthy();
  });

  it('agrupa los controles en un grupo con título y descripción accesibles', () => {
    render(<ShiftToggles shifts={shiftsWith()} onChange={() => {}} />);
    const group = screen.getByRole('group', { name: 'Turnos' });
    expect(group.tagName).toBe('FIELDSET');
    expect(group.getAttribute('aria-describedby')).toBeTruthy();
    expect(
      document.getElementById(group.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toContain('no elimina sus ejercicios ni sus puntuaciones');
    expect(group.querySelectorAll('[role="switch"]')).toHaveLength(4);
  });

  it('cada interruptor conserva su nombre accesible y el foco visible', () => {
    render(<ShiftToggles shifts={shiftsWith()} onChange={() => {}} />);
    for (const shift of TRAINING_SHIFTS) {
      const toggle = screen.getByRole('switch', { name: TRAINING_SHIFT_LABELS[shift] });
      expect(toggle.className).toContain('focus-visible:outline-2');
    }
  });

  it('la rejilla se adapta: una columna en móvil, dos en tablet y cuatro en escritorio', () => {
    render(<ShiftToggles shifts={shiftsWith()} onChange={() => {}} />);
    const grid = screen.getAllByRole('switch')[0]?.parentElement;
    expect(grid?.className).toContain('grid');
    expect(grid?.className).toContain('sm:grid-cols-2');
    expect(grid?.className).toContain('lg:grid-cols-4');
  });
});
