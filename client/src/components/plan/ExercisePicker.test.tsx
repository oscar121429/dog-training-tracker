// @vitest-environment jsdom
import { MAX_PLAN_EXERCISES, type Exercise } from '@dog-training/shared';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExercisePicker } from './ExercisePicker';

afterEach(cleanup);

const exercise = (
  n: number,
  name: string,
  category: Exercise['category'] = 'obediencia',
  scope: Exercise['scope'] = 'global',
  difficulties: Exercise['levels'][number]['difficulty'][] = ['facil'],
): Exercise => ({
  id: `7a1f3b0e-2c0a-4a43-8d57-${String(n).padStart(12, '0')}`,
  scope,
  name,
  category,
  description: null,
  levels: difficulties.map((difficulty, i) => ({
    id: `8a1f3b0e-0000-4a43-8d5${i}-${String(n).padStart(12, '0')}`,
    difficulty,
    instructions: 'i',
    successCriteria: 'c',
  })),
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
});

const SENTADO = exercise(1, 'Sentado', 'obediencia', 'global', ['facil', 'avanzado']);
const QUIETO = exercise(2, 'Quieto', 'obediencia');
const PASEO = exercise(3, 'Paseo sin tirar', 'correa', 'custom', ['intermedio']);
const SOCIAL = exercise(4, 'Socialización con niños', 'socializacion');
const CATALOG = [SENTADO, QUIETO, PASEO, SOCIAL];

const renderPicker = (props: Partial<Parameters<typeof ExercisePicker>[0]> = {}) =>
  render(<ExercisePicker exercises={CATALOG} plannedIds={[]} onAdd={() => {}} {...props} />);

const rows = () =>
  within(screen.getByRole('list', { name: 'Ejercicios que se pueden añadir' })).getAllByRole(
    'listitem',
  );
const names = () => rows().map((row) => within(row).getByText(/./, { selector: 'p' }).textContent);
const add = (name: string) =>
  screen.getByRole('button', { name: `Añadir ${name}` }) as HTMLButtonElement;
const search = (value: string) =>
  fireEvent.change(screen.getByLabelText('Buscar por nombre'), { target: { value } });
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

// Padre mínimo que aplica «añadir», para comprobar el foco con la lista realmente actualizada.
const Harness = ({ initialPlanned = [] as string[] }) => {
  const [planned, setPlanned] = useState(initialPlanned);
  return (
    <ExercisePicker
      exercises={CATALOG}
      plannedIds={planned}
      onAdd={(id) => setPlanned((current) => [...current, id])}
    />
  );
};

describe('ExercisePicker: contenido', () => {
  it('muestra todos los ejercicios si el plan está vacío', () => {
    renderPicker();
    expect(names()).toEqual(['Sentado', 'Quieto', 'Paseo sin tirar', 'Socialización con niños']);
  });

  it('excluye los ejercicios que ya están en el plan', () => {
    renderPicker({ plannedIds: [QUIETO.id, SOCIAL.id] });
    expect(names()).toEqual(['Sentado', 'Paseo sin tirar']);
    expect(screen.queryByRole('button', { name: 'Añadir Quieto' })).toBeNull();
  });

  it('ignora ids del plan que no están en el catálogo', () => {
    renderPicker({ plannedIds: ['desconocido'] });
    expect(rows()).toHaveLength(4);
  });

  it('muestra categoría, origen y niveles de cada ejercicio', () => {
    renderPicker();
    const sentado = within(rows()[0] as HTMLElement);
    expect(sentado.getByText('Predefinido')).toBeTruthy();
    expect(sentado.getByText('Obediencia')).toBeTruthy();
    expect(sentado.getByText('Fácil')).toBeTruthy();
    expect(sentado.getByText('Avanzado')).toBeTruthy();
    const paseo = within(rows()[2] as HTMLElement);
    expect(paseo.getByText('Personalizado')).toBeTruthy();
    expect(paseo.getByText('Correa')).toBeTruthy();
    expect(paseo.getByText('Intermedio')).toBeTruthy();
  });

  it('indica cuántos ejercicios hay disponibles', () => {
    renderPicker({ plannedIds: [SENTADO.id, QUIETO.id, PASEO.id] });
    expect(screen.getByText('1 ejercicio disponible')).toBeTruthy();
    cleanup();
    renderPicker();
    expect(screen.getByText('4 ejercicios disponibles')).toBeTruthy();
  });
});

describe('ExercisePicker: búsqueda y filtros', () => {
  it('busca por nombre sin distinguir mayúsculas ni tildes', () => {
    renderPicker();
    search('SOCIALIZACION');
    expect(names()).toEqual(['Socialización con niños']);
    expect(screen.getByText('1 ejercicio disponible con los filtros aplicados')).toBeTruthy();
  });

  it('la búsqueda solo recorre los ejercicios no incluidos en el plan', () => {
    renderPicker({ plannedIds: [SENTADO.id] });
    search('sentado');
    expect(screen.getByText('Ningún ejercicio coincide con tu búsqueda')).toBeTruthy();
  });

  it('filtra por categoría y por dificultad', () => {
    renderPicker();
    choose('Categoría', 'correa');
    expect(names()).toEqual(['Paseo sin tirar']);
    choose('Categoría', '');
    choose('Dificultad', 'avanzado');
    expect(names()).toEqual(['Sentado']);
  });

  it('combina búsqueda y filtros', () => {
    renderPicker();
    choose('Categoría', 'obediencia');
    search('quie');
    expect(names()).toEqual(['Quieto']);
  });

  it('sin resultados muestra un aviso y «Quitar filtros» restaura la lista', () => {
    renderPicker();
    search('zzz');
    expect(screen.getByText('Ningún ejercicio coincide con tu búsqueda')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Quitar filtros' }));
    expect(rows()).toHaveLength(4);
    expect((screen.getByLabelText('Buscar por nombre') as HTMLInputElement).value).toBe('');
  });

  it('el buscador, la categoría y la dificultad tienen etiqueta', () => {
    renderPicker();
    const form = screen.getByRole('search', { name: 'Buscar ejercicios para añadir' });
    for (const label of ['Buscar por nombre', 'Categoría', 'Dificultad']) {
      expect(within(form).getByLabelText(label)).toBeTruthy();
    }
  });
});

describe('ExercisePicker: añadir', () => {
  it('«Añadir» notifica el id del ejercicio correcto, una sola vez', () => {
    const onAdd = vi.fn();
    renderPicker({ onAdd });
    fireEvent.click(add('Paseo sin tirar'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith(PASEO.id);
  });

  it('cada botón nombra su ejercicio', () => {
    renderPicker();
    for (const e of CATALOG) {
      expect(screen.getByRole('button', { name: `Añadir ${e.name}` })).toBeTruthy();
    }
  });

  it('los botones son nativos y tienen foco visible', () => {
    renderPicker();
    for (const e of CATALOG) {
      expect(add(e.name).type).toBe('button');
      expect(add(e.name).className).toContain('focus-visible:outline-2');
    }
  });

  it('por defecto los botones están habilitados', () => {
    renderPicker();
    expect(CATALOG.every((e) => !add(e.name).disabled)).toBe(true);
  });
});

describe('ExercisePicker: límite y bloqueo', () => {
  it('con el límite alcanzado desactiva «Añadir», avisa y mantiene catálogo y búsqueda', () => {
    const onAdd = vi.fn();
    renderPicker({ maxReached: true, onAdd });
    expect(
      screen.getByText(
        `Has alcanzado el límite de ${MAX_PLAN_EXERCISES} ejercicios en el plan. Quita alguno para poder añadir otro.`,
      ),
    ).toBeTruthy();
    expect(CATALOG.every((e) => add(e.name).disabled)).toBe(true);
    for (const e of CATALOG) fireEvent.click(add(e.name));
    expect(onAdd).not.toHaveBeenCalled();
    // Catálogo y búsqueda siguen visibles y funcionan.
    expect(rows()).toHaveLength(4);
    search('quie');
    expect(names()).toEqual(['Quieto']);
  });

  it('sin el límite no hay aviso', () => {
    renderPicker();
    expect(screen.queryByText(/Has alcanzado el límite/)).toBeNull();
  });

  it('`disabled` bloquea todos los botones sin mostrar el aviso de límite', () => {
    const onAdd = vi.fn();
    renderPicker({ disabled: true, onAdd });
    expect(CATALOG.every((e) => add(e.name).disabled)).toBe(true);
    for (const e of CATALOG) fireEvent.click(add(e.name));
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.queryByText(/Has alcanzado el límite/)).toBeNull();
  });
});

describe('ExercisePicker: estados vacíos', () => {
  it('catálogo vacío', () => {
    renderPicker({ exercises: [] });
    expect(screen.getByText('No hay ejercicios en el catálogo')).toBeTruthy();
    expect(screen.queryByRole('search')).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('todos los ejercicios ya están en el plan', () => {
    renderPicker({ plannedIds: CATALOG.map((e) => e.id) });
    expect(screen.getByText('Todos los ejercicios del catálogo ya están en el plan')).toBeTruthy();
    expect(screen.queryByText('No hay ejercicios en el catálogo')).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('con el límite y todos incluidos, avisa del límite y del estado vacío', () => {
    renderPicker({ plannedIds: CATALOG.map((e) => e.id), maxReached: true });
    expect(screen.getByText(/Has alcanzado el límite/)).toBeTruthy();
    expect(screen.getByText('Todos los ejercicios del catálogo ya están en el plan')).toBeTruthy();
  });
});

describe('ExercisePicker: accesibilidad y foco', () => {
  const status = () =>
    screen.getAllByRole('status').find((el) => el.getAttribute('aria-live') === 'polite');

  it('la sección tiene nombre y hay una región de estado educada vacía al inicio', () => {
    renderPicker();
    expect(screen.getByRole('region', { name: 'Ejercicios disponibles' })).toBeTruthy();
    expect(status()?.textContent).toBe('');
  });

  it('anuncia el ejercicio añadido cuando el padre lo aplica', () => {
    render(<Harness />);
    fireEvent.click(add('Quieto'));
    expect(status()?.textContent).toBe('Quieto añadido al plan');
    expect(screen.queryByRole('button', { name: 'Añadir Quieto' })).toBeNull();
  });

  it('si el padre no aplica el cambio, no anuncia nada', () => {
    renderPicker();
    fireEvent.click(add('Quieto'));
    expect(status()?.textContent).toBe('');
  });

  it('tras añadir, el foco pasa al «Añadir» del ejercicio que ocupa su sitio', () => {
    render(<Harness />);
    add('Quieto').focus();
    fireEvent.click(add('Quieto'));
    expect(document.activeElement).toBe(add('Paseo sin tirar'));
  });

  it('si añadía el último, el foco pasa al anterior', () => {
    render(<Harness />);
    add('Socialización con niños').focus();
    fireEvent.click(add('Socialización con niños'));
    expect(document.activeElement).toBe(add('Paseo sin tirar'));
  });

  it('si no queda ninguno, el foco pasa a la sección', () => {
    render(<Harness initialPlanned={[SENTADO.id, QUIETO.id, PASEO.id]} />);
    add('Socialización con niños').focus();
    fireEvent.click(add('Socialización con niños'));
    expect(document.activeElement).toBe(
      screen.getByRole('region', { name: 'Ejercicios disponibles' }),
    );
  });

  it('una acción que el padre no aplica no mueve el foco por su cuenta', () => {
    renderPicker();
    add('Quieto').focus();
    fireEvent.click(add('Quieto'));
    expect(document.activeElement).toBe(add('Quieto'));
  });
});

describe('ExercisePicker: inmutabilidad', () => {
  it('no modifica el catálogo ni los ids recibidos', () => {
    const catalog = Object.freeze(CATALOG.map((e) => Object.freeze({ ...e })));
    const planned = Object.freeze([QUIETO.id]);
    const snapshot = JSON.stringify([catalog, planned]);
    renderPicker({ exercises: catalog, plannedIds: planned });
    search('a');
    choose('Categoría', 'obediencia');
    for (const button of screen.getAllByRole('button') as HTMLButtonElement[]) {
      fireEvent.click(button);
    }
    expect(JSON.stringify([catalog, planned])).toBe(snapshot);
  });
});
