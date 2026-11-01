// @vitest-environment jsdom
import { TRAINING_SCORE_DESCRIPTIONS } from '@dog-training/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScoreInput } from './ScoreInput';

afterEach(cleanup);

const radios = () => screen.getAllByRole('radio') as HTMLInputElement[];

describe('ScoreInput', () => {
  it('muestra las cinco puntuaciones, de 0 a 4, con su descripción y la leyenda', () => {
    render(<ScoreInput name="s" legend="Puntuación *" value={null} onChange={() => {}} />);
    expect(radios().map((radio) => radio.value)).toEqual(['0', '1', '2', '3', '4']);
    for (const score of [0, 1, 2, 3, 4] as const) {
      expect(screen.getByLabelText(new RegExp(TRAINING_SCORE_DESCRIPTIONS[score]))).toBeTruthy();
    }
    expect(screen.getByRole('group', { name: 'Puntuación *' })).toBeTruthy();
  });

  it('sin valor (null) no marca ninguna opción: la ausencia no es un 0', () => {
    render(<ScoreInput name="s" legend="Puntuación" value={null} onChange={() => {}} />);
    expect(radios().some((radio) => radio.checked)).toBe(false);
  });

  it('un 0 marca la opción 0 y solo esa', () => {
    render(<ScoreInput name="s" legend="Puntuación" value={0} onChange={() => {}} />);
    expect(radios().map((radio) => radio.checked)).toEqual([true, false, false, false, false]);
  });

  it.each([0, 1, 2, 3, 4])('marca solo la opción %s cuando es el valor', (score) => {
    render(<ScoreInput name="s" legend="Puntuación" value={score} onChange={() => {}} />);
    expect(
      radios()
        .filter((radio) => radio.checked)
        .map((radio) => radio.value),
    ).toEqual([String(score)]);
  });

  it('notifica la puntuación elegida como número, también el 0', () => {
    const onChange = vi.fn();
    render(<ScoreInput name="s" legend="Puntuación" value={null} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(/No lo consigue, incluso con ayuda/));
    fireEvent.click(screen.getByLabelText(/Cumple el criterio de éxito del nivel/));
    expect(onChange).toHaveBeenNthCalledWith(1, 0);
    expect(onChange).toHaveBeenNthCalledWith(2, 4);
  });

  it('es un componente controlado: no cambia por sí solo', () => {
    render(<ScoreInput name="s" legend="Puntuación" value={2} onChange={() => {}} />);
    fireEvent.click(screen.getByLabelText(/Cumple el criterio de éxito del nivel/));
    expect(
      radios()
        .filter((radio) => radio.checked)
        .map((radio) => radio.value),
    ).toEqual(['2']);
  });

  it('las cinco opciones comparten nombre (grupo de teclado nativo)', () => {
    render(<ScoreInput name="grupo-x" legend="Puntuación" value={null} onChange={() => {}} />);
    expect(new Set(radios().map((radio) => radio.name))).toEqual(new Set(['grupo-x']));
  });

  it('con error lo muestra y lo asocia al grupo; sin error no hay asociación', () => {
    const { rerender } = render(
      <ScoreInput
        name="s"
        legend="Puntuación"
        value={null}
        error="Selecciona una puntuación"
        onChange={() => {}}
      />,
    );
    const group = screen.getByRole('group', { name: 'Puntuación' });
    expect(screen.getByText('Selecciona una puntuación').id).toBe('s-error');
    expect(group.getAttribute('aria-describedby')).toBe('s-error');

    rerender(<ScoreInput name="s" legend="Puntuación" value={null} onChange={() => {}} />);
    expect(screen.queryByText('Selecciona una puntuación')).toBeNull();
    expect(screen.getByRole('group').getAttribute('aria-describedby')).toBeNull();
  });

  it('deshabilitado, todas las opciones lo están (un navegador no deja elegirlas)', () => {
    render(<ScoreInput name="s" legend="Puntuación" value={3} disabled onChange={() => {}} />);
    expect(radios().every((radio) => radio.disabled)).toBe(true);
    expect(screen.getByRole('group').matches(':disabled')).toBe(true);
    // La puntuación guardada sigue visible.
    expect(
      radios()
        .filter((radio) => radio.checked)
        .map((radio) => radio.value),
    ).toEqual(['3']);
  });
});
