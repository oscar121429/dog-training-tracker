// @vitest-environment jsdom
import type { Exercise } from '@dog-training/shared';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlanList } from './PlanList';

afterEach(cleanup);

const exercise = (n: number, name: string, scope: Exercise['scope'] = 'global'): Exercise => ({
  id: `7a1f3b0e-2c0a-4a43-8d57-${String(n).padStart(12, '0')}`,
  scope,
  name,
  category: 'obediencia',
  description: null,
  levels: [
    {
      id: `8a1f3b0e-0000-4a43-8d57-${String(n).padStart(12, '0')}`,
      difficulty: 'facil',
      instructions: 'i',
      successCriteria: 'c',
    },
    {
      id: `8b1f3b0e-0000-4a43-8d57-${String(n).padStart(12, '0')}`,
      difficulty: 'avanzado',
      instructions: 'i',
      successCriteria: 'c',
    },
  ],
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
});

const SENTADO = exercise(1, 'Sentado');
const QUIETO = exercise(2, 'Quieto');
const JUNTO = exercise(3, 'Junto', 'custom');
const THREE = [SENTADO, QUIETO, JUNTO];

const noop = () => {};
const renderList = (
  exercises: readonly Exercise[],
  props: Partial<Parameters<typeof PlanList>[0]> = {},
) =>
  render(
    <PlanList exercises={exercises} onMoveUp={noop} onMoveDown={noop} onRemove={noop} {...props} />,
  );

const items = () =>
  within(screen.getByRole('list', { name: 'Ejercicios del plan' })).getAllByRole('listitem');
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

// Padre mínimo que aplica las acciones, para comprobar el foco con la lista realmente reordenada.
const Harness = ({ initial }: { initial: Exercise[] }) => {
  const [list, setList] = useState(initial);
  const swap = (id: string, offset: number) =>
    setList((current) => {
      const from = current.findIndex((e) => e.id === id);
      const to = from + offset;
      const a = current[from];
      const b = current[to];
      if (a === undefined || b === undefined) return current;
      const copy = [...current];
      copy[from] = b;
      copy[to] = a;
      return copy;
    });
  return (
    <PlanList
      exercises={list}
      onMoveUp={(id) => swap(id, -1)}
      onMoveDown={(id) => swap(id, 1)}
      onRemove={(id) => setList((current) => current.filter((e) => e.id !== id))}
    />
  );
};

describe('PlanList: contenido', () => {
  it('muestra los ejercicios en el orden recibido, con su posición', () => {
    renderList(THREE);
    const rows = items();
    expect(rows).toHaveLength(3);
    ['Sentado', 'Quieto', 'Junto'].forEach((name, index) => {
      const row = within(rows[index] as HTMLElement);
      expect(row.getByText(name)).toBeTruthy();
      expect(row.getByLabelText(`Posición ${index + 1}`).textContent).toBe(String(index + 1));
    });
  });

  it('muestra las etiquetas de cada ejercicio: origen, categoría y niveles', () => {
    renderList([SENTADO, JUNTO]);
    const [first, second] = items() as [HTMLElement, HTMLElement];
    expect(within(first).getByText('Predefinido')).toBeTruthy();
    expect(within(first).getByText('Obediencia')).toBeTruthy();
    expect(within(first).getByText('Fácil')).toBeTruthy();
    expect(within(first).getByText('Avanzado')).toBeTruthy();
    expect(within(second).getByText('Personalizado')).toBeTruthy();
  });

  it('muestra siempre la explicación sobre los registros históricos', () => {
    const text = 'Quitar un ejercicio del plan no elimina sus registros históricos';
    renderList(THREE);
    expect(screen.getByText(text)).toBeTruthy();
    cleanup();
    renderList([]);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('sin ejercicios muestra el estado vacío y ninguna lista ni botón', () => {
    renderList([]);
    expect(screen.getByText('Todavía no hay ejercicios en el plan')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});

describe('PlanList: acciones', () => {
  it('cada botón nombra su ejercicio', () => {
    renderList([SENTADO, QUIETO]);
    for (const name of ['Sentado', 'Quieto']) {
      for (const verb of ['Subir', 'Bajar', 'Quitar']) {
        expect(screen.getByRole('button', { name: `${verb} ${name}` })).toBeTruthy();
      }
    }
  });

  it('Subir notifica el ejercicio y no llama a las otras acciones', () => {
    const [up, down, remove] = [vi.fn(), vi.fn(), vi.fn()];
    renderList(THREE, { onMoveUp: up, onMoveDown: down, onRemove: remove });
    fireEvent.click(button('Subir Quieto'));
    expect(up).toHaveBeenCalledWith(QUIETO.id);
    expect(down).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('Bajar notifica el ejercicio', () => {
    const [up, down, remove] = [vi.fn(), vi.fn(), vi.fn()];
    renderList(THREE, { onMoveUp: up, onMoveDown: down, onRemove: remove });
    fireEvent.click(button('Bajar Quieto'));
    expect(down).toHaveBeenCalledWith(QUIETO.id);
    expect(up).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('Quitar notifica el ejercicio', () => {
    const [up, down, remove] = [vi.fn(), vi.fn(), vi.fn()];
    renderList(THREE, { onMoveUp: up, onMoveDown: down, onRemove: remove });
    fireEvent.click(button('Quitar Sentado'));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(SENTADO.id);
    expect(up).not.toHaveBeenCalled();
    expect(down).not.toHaveBeenCalled();
  });

  it('«Subir» está desactivado en el primero y «Bajar» en el último; el resto, activos', () => {
    renderList(THREE);
    expect(button('Subir Sentado').disabled).toBe(true);
    expect(button('Bajar Junto').disabled).toBe(true);
    expect(button('Bajar Sentado').disabled).toBe(false);
    expect(button('Subir Junto').disabled).toBe(false);
    expect(button('Subir Quieto').disabled).toBe(false);
    expect(button('Bajar Quieto').disabled).toBe(false);
    for (const name of ['Sentado', 'Quieto', 'Junto']) {
      expect(button(`Quitar ${name}`).disabled).toBe(false);
    }
  });

  it('con un solo ejercicio no se puede subir ni bajar, pero sí quitar', () => {
    renderList([SENTADO]);
    expect(button('Subir Sentado').disabled).toBe(true);
    expect(button('Bajar Sentado').disabled).toBe(true);
    expect(button('Quitar Sentado').disabled).toBe(false);
  });

  it('un botón desactivado en un extremo no notifica', () => {
    const [up, down] = [vi.fn(), vi.fn()];
    renderList(THREE, { onMoveUp: up, onMoveDown: down });
    fireEvent.click(button('Subir Sentado'));
    fireEvent.click(button('Bajar Junto'));
    expect(up).not.toHaveBeenCalled();
    expect(down).not.toHaveBeenCalled();
  });

  it('`disabled` bloquea todas las acciones', () => {
    const [up, down, remove] = [vi.fn(), vi.fn(), vi.fn()];
    renderList(THREE, { onMoveUp: up, onMoveDown: down, onRemove: remove, disabled: true });
    const buttons = screen.getAllByRole('button') as HTMLButtonElement[];
    expect(buttons).toHaveLength(9);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    for (const b of buttons) fireEvent.click(b);
    expect(up).not.toHaveBeenCalled();
    expect(down).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('los botones tienen foco visible y son nativos', () => {
    renderList([SENTADO, QUIETO]);
    for (const b of screen.getAllByRole('button')) {
      expect(b.tagName).toBe('BUTTON');
      expect((b as HTMLButtonElement).type).toBe('button');
      expect(b.className).toContain('focus-visible:outline-2');
    }
  });
});

describe('PlanList: anuncios', () => {
  const status = () => screen.getByRole('status');

  it('la región de estado es educada y existe desde el principio, vacía', () => {
    renderList(THREE);
    expect(status().getAttribute('aria-live')).toBe('polite');
    expect(status().textContent).toBe('');
  });

  it('anuncia la nueva posición tras subir y tras bajar', () => {
    render(<Harness initial={THREE} />);
    fireEvent.click(button('Subir Quieto'));
    expect(status().textContent).toBe('Quieto: posición 1 de 3');
    fireEvent.click(button('Bajar Quieto'));
    expect(status().textContent).toBe('Quieto: posición 2 de 3');
  });

  it('anuncia la retirada y cuántos quedan', () => {
    render(<Harness initial={THREE} />);
    fireEvent.click(button('Quitar Quieto'));
    expect(status().textContent).toBe('Quieto quitado del plan. Quedan 2 ejercicios');
    fireEvent.click(button('Quitar Junto'));
    expect(status().textContent).toBe('Junto quitado del plan. Queda 1 ejercicio');
    fireEvent.click(button('Quitar Sentado'));
    expect(status().textContent).toBe('Sentado quitado del plan. El plan está vacío');
  });

  it('si el padre no aplica el cambio, no anuncia una retirada que no ha ocurrido', () => {
    renderList(THREE);
    fireEvent.click(button('Quitar Quieto'));
    expect(status().textContent).toBe('');
  });
});

describe('PlanList: foco', () => {
  it('tras subir o bajar, el foco sigue en el mismo botón del ejercicio movido', () => {
    render(<Harness initial={THREE} />);
    button('Bajar Sentado').focus();
    fireEvent.click(button('Bajar Sentado'));
    expect(document.activeElement).toBe(button('Bajar Sentado'));
    expect(items().map((li) => within(li).getByLabelText(/^Posición/).textContent)).toEqual([
      '1',
      '2',
      '3',
    ]);
    expect(within(items()[1] as HTMLElement).getByText('Sentado')).toBeTruthy();
  });

  it('si el ejercicio llega al último puesto, el foco pasa a «Subir» (Bajar queda desactivado)', () => {
    render(<Harness initial={[SENTADO, QUIETO]} />);
    button('Bajar Sentado').focus();
    fireEvent.click(button('Bajar Sentado'));
    expect(button('Bajar Sentado').disabled).toBe(true);
    expect(document.activeElement).toBe(button('Subir Sentado'));
  });

  it('si llega al primer puesto, el foco pasa a «Bajar»', () => {
    render(<Harness initial={[SENTADO, QUIETO]} />);
    button('Subir Quieto').focus();
    fireEvent.click(button('Subir Quieto'));
    expect(document.activeElement).toBe(button('Bajar Quieto'));
  });

  it('tras quitar un ejercicio, el foco pasa al «Quitar» del que ocupa su sitio', () => {
    render(<Harness initial={THREE} />);
    button('Quitar Quieto').focus();
    fireEvent.click(button('Quitar Quieto'));
    expect(document.activeElement).toBe(button('Quitar Junto'));
  });

  it('si quitaba el último, el foco pasa al «Quitar» del anterior', () => {
    render(<Harness initial={THREE} />);
    button('Quitar Junto').focus();
    fireEvent.click(button('Quitar Junto'));
    expect(document.activeElement).toBe(button('Quitar Quieto'));
  });

  it('si quita el único ejercicio, el foco pasa al aviso de plan vacío', () => {
    render(<Harness initial={[SENTADO]} />);
    button('Quitar Sentado').focus();
    fireEvent.click(button('Quitar Sentado'));
    expect(document.activeElement).toBe(screen.getByText('Todavía no hay ejercicios en el plan'));
  });

  it('una acción que el padre no aplica no mueve el foco por su cuenta', () => {
    renderList(THREE);
    button('Quitar Quieto').focus();
    fireEvent.click(button('Quitar Quieto'));
    expect(document.activeElement).toBe(button('Quitar Quieto'));
  });
});

describe('PlanList: inmutabilidad', () => {
  it('no modifica el array ni los ejercicios recibidos', () => {
    const list = Object.freeze(THREE.map((e) => Object.freeze({ ...e })));
    const snapshot = JSON.stringify(list);
    renderList(list);
    for (const b of screen.getAllByRole('button') as HTMLButtonElement[]) {
      if (!b.disabled) fireEvent.click(b);
    }
    expect(JSON.stringify(list)).toBe(snapshot);
  });
});
