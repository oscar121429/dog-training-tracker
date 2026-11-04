// @vitest-environment jsdom
import {
  TRAINING_SHIFTS,
  type Exercise,
  type ShiftTrainingLog,
  type TrainingDayEntry,
  type TrainingDayShift,
  type TrainingShift,
} from '@dog-training/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { summarizeShift } from '../../lib/trainingDayEdit';
import { ShiftTabs, shiftPanelId, shiftTabId } from './ShiftTabs';

afterEach(cleanup);

const STAMP = '2026-11-04T10:00:00.000Z';
const exercise = (n: number): Exercise => ({
  id: `7a1f3b0e-2c0a-4a43-8d57-${String(n).padStart(12, '0')}`,
  scope: 'global',
  name: `Ejercicio ${n}`,
  category: 'obediencia',
  description: null,
  levels: [],
  createdAt: STAMP,
  updatedAt: STAMP,
});

const log = (n: number, shift: TrainingShift): ShiftTrainingLog => ({
  id: `9c1f3b0e-2c0a-4a43-8d57-${String(n).padStart(12, '0')}`,
  petId: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
  petName: 'Luna',
  exerciseId: exercise(n).id,
  exerciseName: `Ejercicio ${n}`,
  levelId: '8a1f3b0e-2c0a-4a43-8d57-000000000011',
  difficulty: 'facil',
  shift,
  trainedOn: '2026-11-04',
  score: 2,
  notes: null,
  createdAt: STAMP,
  updatedAt: STAMP,
});

const entry = (n: number, scoredIn: TrainingShift | null, planned = true): TrainingDayEntry => ({
  exercise: exercise(n),
  planned,
  suggestedLevelId: null,
  log: scoredIn === null ? null : log(n, scoredIn),
});

// casa: 2 puntuados y 1 pendiente · mañana: 0 y 3 · tarde (desactivada): 1 y 1 · noche: vacío.
const SHIFTS: TrainingDayShift[] = [
  {
    shift: 'casa',
    enabled: true,
    entries: [entry(1, 'casa'), entry(2, 'casa'), entry(3, null)],
  },
  { shift: 'manana', enabled: true, entries: [entry(1, null), entry(2, null), entry(3, null)] },
  { shift: 'tarde', enabled: false, entries: [entry(1, 'tarde'), entry(2, null)] },
  { shift: 'noche', enabled: true, entries: [] },
];

const Harness = ({
  shifts = SHIFTS,
  initial = 'casa',
  onSelect,
  idPrefix,
}: {
  shifts?: TrainingDayShift[];
  initial?: TrainingShift;
  onSelect?: (shift: TrainingShift) => void;
  idPrefix?: string;
}) => {
  const [selected, setSelected] = useState<TrainingShift>(initial);
  return (
    <ShiftTabs
      shifts={shifts}
      selected={selected}
      idPrefix={idPrefix}
      onSelect={(shift) => {
        onSelect?.(shift);
        setSelected(shift);
      }}
    />
  );
};

const tab = (name: RegExp | string) => screen.getByRole('tab', { name }) as HTMLButtonElement;
const casa = () => tab(/^Casa/);
const manana = () => tab(/^Mañana/);
const tarde = () => tab(/^Tarde/);
const noche = () => tab(/^Noche/);
const press = (element: HTMLElement, key: string) => fireEvent.keyDown(element, { key });

describe('ShiftTabs: estructura', () => {
  it('muestra una lista de pestañas con los cuatro turnos en orden', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist', { name: 'Turnos de entrenamiento' })).toBeTruthy();
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(4);
    expect(tabs.map((t) => t.querySelector('span')?.textContent)).toEqual([
      'Casa',
      'Mañana',
      'Tarde',
      'Noche',
    ]);
  });

  it('el nombre accesible del grupo se puede cambiar', () => {
    render(
      <ShiftTabs shifts={SHIFTS} selected="casa" onSelect={() => {}} label="Turnos del día" />,
    );
    expect(screen.getByRole('tablist', { name: 'Turnos del día' })).toBeTruthy();
  });

  it('las pestañas son botones de tipo button', () => {
    render(<Harness />);
    for (const t of screen.getAllByRole('tab')) {
      expect(t.tagName).toBe('BUTTON');
      expect(t.getAttribute('type')).toBe('button');
    }
  });
});

describe('ShiftTabs: selección', () => {
  it.each(TRAINING_SHIFTS)('la selección inicial puede ser %s', (shift) => {
    render(<Harness initial={shift} />);
    const selected = screen
      .getAllByRole('tab')
      .filter((t) => t.getAttribute('aria-selected') === 'true');
    expect(selected).toHaveLength(1);
    expect(selected[0]?.id).toContain(`-tab-${shift}`);
  });

  it('un clic cambia de turno y avisa con onSelect', () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    fireEvent.click(manana());
    expect(onSelect).toHaveBeenCalledWith('manana');
    expect(manana().getAttribute('aria-selected')).toBe('true');
    expect(casa().getAttribute('aria-selected')).toBe('false');
  });

  it('es controlado: sin cambiar la prop, la selección no se mueve', () => {
    const onSelect = vi.fn();
    render(<ShiftTabs shifts={SHIFTS} selected="casa" onSelect={onSelect} />);
    fireEvent.click(noche());
    expect(onSelect).toHaveBeenCalledWith('noche');
    expect(casa().getAttribute('aria-selected')).toBe('true');
    expect(noche().getAttribute('aria-selected')).toBe('false');
  });

  it('la pestaña seleccionada se distingue también sin color (negrita y trazo grueso)', () => {
    render(<Harness />);
    expect(casa().className).toContain('font-semibold');
    expect(casa().className).toContain('border-slate-900');
    expect(manana().className).not.toContain('font-semibold');
  });
});

describe('ShiftTabs: resúmenes', () => {
  it('cada pestaña muestra sus puntuados y pendientes', () => {
    render(<Harness />);
    expect(casa().textContent).toContain('2 puntuados');
    expect(casa().textContent).toContain('1 pendiente');
    expect(manana().textContent).toContain('0 puntuados');
    expect(manana().textContent).toContain('3 pendientes');
    expect(tarde().textContent).toContain('1 puntuado');
    expect(tarde().textContent).toContain('1 pendiente');
  });

  it('los contadores coinciden con summarizeShift', () => {
    render(<Harness />);
    for (const shift of SHIFTS) {
      const { scored, pending } = summarizeShift(shift);
      const text = screen
        .getAllByRole('tab')
        .find((t) => t.id.endsWith(`-tab-${shift.shift}`))!.textContent!;
      expect(text).toContain(`${scored} puntuado`);
      expect(text).toContain(`${pending} pendiente`);
    }
  });

  it('los resúmenes son independientes por turno', () => {
    const { rerender } = render(<ShiftTabs shifts={SHIFTS} selected="casa" onSelect={() => {}} />);
    const changed = SHIFTS.map((s) =>
      s.shift === 'manana'
        ? { ...s, entries: [entry(1, 'manana'), entry(2, 'manana'), entry(3, 'manana')] }
        : s,
    );
    rerender(<ShiftTabs shifts={changed} selected="casa" onSelect={() => {}} />);
    expect(manana().textContent).toContain('3 puntuados');
    expect(manana().textContent).toContain('0 pendientes');
    expect(casa().textContent).toContain('2 puntuados');
    expect(casa().textContent).toContain('1 pendiente');
  });

  it('los ejercicios retirados no cuentan como pendientes ni como puntuados', () => {
    const shifts = SHIFTS.map((s) =>
      s.shift === 'noche' ? { ...s, entries: [entry(1, null), entry(9, 'noche', false)] } : s,
    );
    render(<Harness shifts={shifts} />);
    expect(noche().textContent).toContain('0 puntuados');
    expect(noche().textContent).toContain('1 pendiente');
  });

  it('con cero ejercicios muestra ceros y sigue siendo seleccionable', () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    expect(noche().textContent).toContain('0 puntuados');
    expect(noche().textContent).toContain('0 pendientes');
    fireEvent.click(noche());
    expect(onSelect).toHaveBeenCalledWith('noche');
  });

  it('el nombre accesible incluye turno y contadores', () => {
    render(<Harness />);
    expect(casa().getAttribute('aria-label')).toBe('Casa: 2 puntuados, 1 pendiente');
    expect(manana().getAttribute('aria-label')).toBe('Mañana: 0 puntuados, 3 pendientes');
  });
});

describe('ShiftTabs: turnos desactivados', () => {
  it('se identifican con texto y en el nombre accesible', () => {
    render(<Harness />);
    expect(tarde().textContent).toContain('Desactivado');
    expect(tarde().getAttribute('aria-label')).toBe(
      'Tarde: 1 puntuado, 1 pendiente, turno desactivado',
    );
    expect(casa().textContent).not.toContain('Desactivado');
    expect(screen.getAllByText('Desactivado')).toHaveLength(1);
  });

  it('se diferencian visualmente (borde punteado)', () => {
    render(<Harness />);
    expect(tarde().className).toContain('border-dashed');
    expect(manana().className).not.toContain('border-dashed');
  });

  it('NO están deshabilitados: se pueden enfocar y seleccionar', () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    expect(tarde().disabled).toBe(false);
    expect(tarde().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(tarde());
    expect(onSelect).toHaveBeenCalledWith('tarde');
    expect(tarde().getAttribute('aria-selected')).toBe('true');
    // Seleccionado, conserva su indicación de desactivado.
    expect(tarde().textContent).toContain('Desactivado');
  });

  it('el teclado también llega a un turno desactivado', () => {
    render(<Harness initial="manana" />);
    press(manana(), 'ArrowRight');
    expect(document.activeElement).toBe(tarde());
    expect(tarde().getAttribute('aria-selected')).toBe('true');
  });
});

describe('ShiftTabs: teclado', () => {
  it('flecha derecha: siguiente pestaña, con foco y selección', () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    casa().focus();
    press(casa(), 'ArrowRight');
    expect(document.activeElement).toBe(manana());
    expect(manana().getAttribute('aria-selected')).toBe('true');
    expect(onSelect).toHaveBeenCalledWith('manana');
  });

  it('flecha izquierda: pestaña anterior', () => {
    render(<Harness initial="tarde" />);
    tarde().focus();
    press(tarde(), 'ArrowLeft');
    expect(document.activeElement).toBe(manana());
    expect(manana().getAttribute('aria-selected')).toBe('true');
  });

  it('la flecha derecha da la vuelta de la última a la primera', () => {
    render(<Harness initial="noche" />);
    noche().focus();
    press(noche(), 'ArrowRight');
    expect(document.activeElement).toBe(casa());
    expect(casa().getAttribute('aria-selected')).toBe('true');
  });

  it('la flecha izquierda da la vuelta de la primera a la última', () => {
    render(<Harness initial="casa" />);
    casa().focus();
    press(casa(), 'ArrowLeft');
    expect(document.activeElement).toBe(noche());
    expect(noche().getAttribute('aria-selected')).toBe('true');
  });

  it('Inicio va a la primera y Fin a la última', () => {
    render(<Harness initial="tarde" />);
    tarde().focus();
    press(tarde(), 'End');
    expect(document.activeElement).toBe(noche());
    expect(noche().getAttribute('aria-selected')).toBe('true');
    press(noche(), 'Home');
    expect(document.activeElement).toBe(casa());
    expect(casa().getAttribute('aria-selected')).toBe('true');
  });

  it('Inicio estando en la primera no vuelve a avisar, pero mantiene el foco', () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    casa().focus();
    press(casa(), 'Home');
    expect(onSelect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(casa());
  });

  it('las teclas gestionadas no hacen scroll (preventDefault) y las demás se ignoran', () => {
    render(<Harness />);
    const handled = fireEvent.keyDown(casa(), { key: 'ArrowRight' });
    expect(handled).toBe(false);
    const ignored = fireEvent.keyDown(casa(), { key: 'a' });
    expect(ignored).toBe(true);
    const arrowDown = fireEvent.keyDown(casa(), { key: 'ArrowDown' });
    expect(arrowDown).toBe(true);
  });

  it('con Ctrl, Alt o Meta no intercepta las flechas', () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    for (const modifier of ['ctrlKey', 'altKey', 'metaKey']) {
      const result = fireEvent.keyDown(casa(), { key: 'ArrowRight', [modifier]: true });
      expect(result).toBe(true);
    }
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('recorre las cuatro pestañas con flechas sucesivas', () => {
    render(<Harness />);
    casa().focus();
    const visited: (string | undefined)[] = [];
    for (let i = 0; i < 4; i += 1) {
      press(document.activeElement as HTMLElement, 'ArrowRight');
      visited.push(document.activeElement?.id.split('-tab-')[1]);
    }
    expect(visited).toEqual(['manana', 'tarde', 'noche', 'casa']);
  });
});

describe('ShiftTabs: foco y tabIndex (tabulación en rodillo)', () => {
  it('solo la pestaña seleccionada es tabulable', () => {
    render(<Harness initial="manana" />);
    expect(casa().tabIndex).toBe(-1);
    expect(manana().tabIndex).toBe(0);
    expect(tarde().tabIndex).toBe(-1);
    expect(noche().tabIndex).toBe(-1);
  });

  it('el tabIndex sigue a la selección al navegar con teclado y con clic', () => {
    render(<Harness />);
    casa().focus();
    press(casa(), 'ArrowRight');
    expect(manana().tabIndex).toBe(0);
    expect(casa().tabIndex).toBe(-1);
    fireEvent.click(noche());
    expect(noche().tabIndex).toBe(0);
    expect(manana().tabIndex).toBe(-1);
  });

  it('exactamente una pestaña es tabulable en todo momento', () => {
    render(<Harness />);
    for (const shift of TRAINING_SHIFTS) {
      fireEvent.click(screen.getAllByRole('tab').find((t) => t.id.endsWith(`-tab-${shift}`))!);
      expect(screen.getAllByRole('tab').filter((t) => t.tabIndex === 0)).toHaveLength(1);
    }
  });
});

describe('ShiftTabs: ARIA e identificadores', () => {
  it('cada pestaña controla el panel de su turno y tiene un id propio', () => {
    render(<Harness idPrefix="p" />);
    for (const shift of TRAINING_SHIFTS) {
      const element = document.getElementById(shiftTabId('p', shift))!;
      expect(element.getAttribute('role')).toBe('tab');
      expect(element.getAttribute('aria-controls')).toBe(shiftPanelId('p', shift));
    }
  });

  it('aria-selected es true solo en la seleccionada', () => {
    render(<Harness initial="tarde" />);
    expect(screen.getAllByRole('tab').map((t) => t.getAttribute('aria-selected'))).toEqual([
      'false',
      'false',
      'true',
      'false',
    ]);
  });

  it('la lista es horizontal', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist').getAttribute('aria-orientation')).toBe('horizontal');
  });

  it('un panel pintado por quien la usa queda enlazado con su pestaña', () => {
    render(
      <>
        <Harness idPrefix="x" initial="noche" />
        <div
          role="tabpanel"
          id={shiftPanelId('x', 'noche')}
          aria-labelledby={shiftTabId('x', 'noche')}
        >
          contenido
        </div>
      </>,
    );
    const panel = screen.getByRole('tabpanel', { name: /^Noche/ });
    expect(panel.id).toBe(noche().getAttribute('aria-controls'));
  });

  it('varias instancias no comparten identificadores', () => {
    render(
      <>
        <Harness />
        <Harness />
      </>,
    );
    const ids = Array.from(document.querySelectorAll('[id]')).map((el) => el.id);
    expect(ids).toHaveLength(8);
    expect(new Set(ids).size).toBe(8);
    const controls = screen.getAllByRole('tab').map((t) => t.getAttribute('aria-controls'));
    expect(new Set(controls).size).toBe(8);
  });

  it('con idPrefix los ids son predecibles', () => {
    render(<Harness idPrefix="mi-prefijo" />);
    expect(casa().id).toBe('mi-prefijo-tab-casa');
    expect(casa().getAttribute('aria-controls')).toBe('mi-prefijo-panel-casa');
  });
});
