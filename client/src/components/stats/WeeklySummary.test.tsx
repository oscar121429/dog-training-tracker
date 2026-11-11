// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatWeekRange } from '../../lib/statsFormat';
import { mockViewport } from '../../testing/helpers';
import { WeeklySummary } from './WeeklySummary';

const WEEKS = [
  { weekStart: '2026-10-26', activeDays: 2, scoreCount: 4, averageScore: 1.75 },
  { weekStart: '2026-11-02', activeDays: 1, scoreCount: 1, averageScore: 4 },
];

let restore: (() => void) | null = null;
afterEach(() => {
  cleanup();
  restore?.();
  restore = null;
});

describe('WeeklySummary: pantallas anchas', () => {
  it('es una tabla con cabeceras, una fila por semana y la media con su escala de color', () => {
    render(<WeeklySummary weeks={WEEKS} />);
    const table = screen.getByRole('table', {
      name: 'Resumen semanal de actividad y puntuaciones',
    });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Semana', 'Días con actividad', 'Puntuaciones', 'Media (0 a 4)']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain(formatWeekRange('2026-10-26'));
    const badge = rows[0]?.querySelector('[data-average]');
    expect(badge?.getAttribute('data-average')).toBe('1.75');
    expect(badge?.className).toContain('bg-score-2');
    expect(badge?.textContent).toBe('Media 1,75/4');
  });
});

describe('WeeklySummary: móvil', () => {
  it('sin tabla que desborde: una tarjeta por semana con su media, días y puntuaciones', () => {
    restore = mockViewport(false);
    render(<WeeklySummary weeks={WEEKS} />);
    expect(screen.queryByRole('table')).toBeNull();
    const list = screen.getByRole('list', { name: 'Resumen semanal de actividad y puntuaciones' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain(formatWeekRange('2026-10-26'));
    expect(items[0]?.textContent).toContain('2 días con actividad · 4 puntuaciones');
    expect(items[0]?.querySelector('[data-average]')?.getAttribute('data-average')).toBe('1.75');
    // Singular.
    expect(items[1]?.textContent).toContain('1 día con actividad · 1 puntuación');
  });

  it('solo se monta una de las dos presentaciones (sin contenido duplicado)', () => {
    restore = mockViewport(false);
    render(<WeeklySummary weeks={WEEKS} />);
    expect(document.querySelectorAll('[data-average]')).toHaveLength(2);
  });
});
