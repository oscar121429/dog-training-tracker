// @vitest-environment jsdom
import { TRAINING_SHIFTS, TRAINING_SHIFT_LABELS } from '@dog-training/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Icon } from './icons';
import { ShiftToggle } from './ShiftToggle';

afterEach(cleanup);

describe('ShiftToggle', () => {
  it.each(TRAINING_SHIFTS)('el interruptor del turno «%s» se llama como su etiqueta', (shift) => {
    render(<ShiftToggle shift={shift} enabled onChange={() => {}} />);
    expect(screen.getByRole('switch', { name: TRAINING_SHIFT_LABELS[shift] })).toBeTruthy();
  });

  it('activado: aria-checked verdadero y texto «Activado»', () => {
    render(<ShiftToggle shift="manana" enabled onChange={() => {}} />);
    const toggle = screen.getByRole('switch', { name: 'Mañana' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle.textContent).toContain('Activado');
    expect(toggle.textContent).not.toContain('Desactivado');
  });

  it('desactivado: aria-checked falso y texto «Desactivado»', () => {
    render(<ShiftToggle shift="noche" enabled={false} onChange={() => {}} />);
    const toggle = screen.getByRole('switch', { name: 'Noche' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(toggle.textContent).toContain('Desactivado');
  });

  it('el estado se distingue por texto y no solo por estilo', () => {
    const { rerender } = render(<ShiftToggle shift="casa" enabled onChange={() => {}} />);
    const on = screen.getByRole('switch').className;
    rerender(<ShiftToggle shift="casa" enabled={false} onChange={() => {}} />);
    expect(screen.getByRole('switch').className).not.toBe(on);
    expect(screen.getByText('Desactivado')).toBeTruthy();
  });

  it('al pulsar un turno activado notifica false', () => {
    const onChange = vi.fn();
    render(<ShiftToggle shift="tarde" enabled onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Tarde' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('al pulsar un turno desactivado notifica true', () => {
    const onChange = vi.fn();
    render(<ShiftToggle shift="tarde" enabled={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Tarde' }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('es controlado: no cambia por sí solo si el padre no actualiza `enabled`', () => {
    render(<ShiftToggle shift="casa" enabled onChange={() => {}} />);
    fireEvent.click(screen.getByRole('switch'));
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');
  });

  it('es un botón nativo de tipo button, sin tabindex y enfocable por código', () => {
    render(<ShiftToggle shift="casa" enabled onChange={() => {}} />);
    const toggle = screen.getByRole('switch') as HTMLButtonElement;
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.type).toBe('button');
    expect(toggle.hasAttribute('tabindex')).toBe(false);
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
  });

  it('declara un indicador de foco visible', () => {
    render(<ShiftToggle shift="casa" enabled onChange={() => {}} />);
    expect(screen.getByRole('switch').className).toContain('focus-visible:outline-2');
  });

  it('el texto de estado no se anuncia dos veces y el control visual es decorativo', () => {
    render(<ShiftToggle shift="casa" enabled onChange={() => {}} />);
    expect(screen.getByText('Activado').getAttribute('aria-hidden')).toBe('true');
    const toggle = screen.getByRole('switch');
    expect(toggle.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThanOrEqual(2);
  });

  it('deshabilitado: el botón queda con disabled y un clic no llama a onChange', () => {
    const onChange = vi.fn();
    render(<ShiftToggle shift="casa" enabled onChange={onChange} disabled />);
    const toggle = screen.getByRole('switch') as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    fireEvent.click(toggle);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('iconos de flecha', () => {
  it.each(['arrowUp', 'arrowDown'] as const)(
    '«%s» es decorativo y tiene el tamaño por defecto',
    (name) => {
      const { container } = render(<Icon name={name} />);
      const svg = container.querySelector('svg');
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
      expect(svg?.getAttribute('focusable')).toBe('false');
      expect(svg?.getAttribute('class')).toBe('size-5');
      expect(svg?.querySelector('path')?.getAttribute('d')).toBeTruthy();
    },
  );

  it('arriba y abajo son distintos', () => {
    const up = render(<Icon name="arrowUp" />).container.innerHTML;
    cleanup();
    const down = render(<Icon name="arrowDown" />).container.innerHTML;
    expect(up).not.toBe(down);
  });
});
