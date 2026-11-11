// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ScoreChart, ScoreTable } from './ScoreChart';

afterEach(cleanup);

const FROM = '2026-10-26';
const TO = '2026-11-04';
// 26 y 27 de octubre son días consecutivos; el 30 queda aislado; el resto son huecos.
const POINTS = [
  { date: '2026-10-26', averageScore: 2.33, scoreCount: 3 },
  { date: '2026-10-27', averageScore: 3, scoreCount: 1 },
  { date: '2026-10-30', averageScore: 0, scoreCount: 2 },
];

const circles = () => screen.getAllByTestId('chart-point');
const cy = (element: Element) => Number(element.getAttribute('cy'));

describe('ScoreChart', () => {
  it('es una imagen con título y descripción accesibles', () => {
    render(
      <ScoreChart points={POINTS} from={FROM} to={TO} subject="Luna (todos los ejercicios)" />,
    );
    const chart = screen.getByRole('img', {
      name: /Evolución de la puntuación media diaria de Luna \(todos los ejercicios\)/,
    });
    expect(chart.textContent).toContain('3 días con datos');
    expect(chart.textContent).toContain('Los días sin registros quedan en blanco');
  });

  it('dibuja un punto por día con datos y ninguno para los huecos', () => {
    render(<ScoreChart points={POINTS} from={FROM} to={TO} subject="Luna" />);
    expect(circles()).toHaveLength(3);
  });

  it('el eje vertical va de 0 a 4 y la posición de cada punto lo respeta (un 0 real está abajo)', () => {
    const { container } = render(<ScoreChart points={POINTS} from={FROM} to={TO} subject="Luna" />);
    const labels = Array.from(container.querySelectorAll('text'))
      .map((node) => node.textContent ?? '')
      .filter((text) => /^[0-4]$/.test(text));
    expect(labels).toEqual(['0', '1', '2', '3', '4']);
    const [a, b, zero] = circles();
    // Escala: 0 → 244 (abajo), 4 → 16 (arriba); mayor puntuación, más arriba.
    expect(cy(zero as Element)).toBeCloseTo(244);
    expect(cy(b as Element)).toBeLessThan(cy(a as Element));
    expect(cy(a as Element)).toBeLessThan(cy(zero as Element));
  });

  it('el eje horizontal respeta la escala de días: el hueco entre el 27 y el 30 se nota', () => {
    render(<ScoreChart points={POINTS} from={FROM} to={TO} subject="Luna" />);
    const [a, b, c] = circles().map((node) => Number(node.getAttribute('cx')));
    expect((b as number) - (a as number)).toBeCloseTo(((c as number) - (b as number)) / 3);
  });

  it('la línea solo une días consecutivos: no cruza los huecos', () => {
    render(<ScoreChart points={POINTS} from={FROM} to={TO} subject="Luna" />);
    const lines = screen.getAllByTestId('chart-line');
    expect(lines).toHaveLength(1);
    // Solo los dos puntos consecutivos (26 y 27): el aislado del 30 no forma línea.
    expect((lines[0] as Element).getAttribute('points')?.split(' ')).toHaveLength(2);
  });

  it('sin días consecutivos no hay líneas, solo puntos', () => {
    render(
      <ScoreChart
        points={[POINTS[0], POINTS[2]] as typeof POINTS}
        from={FROM}
        to={TO}
        subject="Luna"
      />,
    );
    expect(screen.queryAllByTestId('chart-line')).toHaveLength(0);
    expect(circles()).toHaveLength(2);
  });

  it('cada punto tiene un título con su fecha, su media y cuántas puntuaciones la forman', () => {
    render(<ScoreChart points={POINTS} from={FROM} to={TO} subject="Luna" />);
    expect(
      screen.getByText('26 oct 2026: media 2,33 (3 puntuaciones)', { selector: 'title' }),
    ).toBeTruthy();
    expect(
      screen.getByText('30 oct 2026: media 0 (2 puntuaciones)', { selector: 'title' }),
    ).toBeTruthy();
  });

  it('un solo día de intervalo y un solo punto no rompen la escala', () => {
    render(
      <ScoreChart
        points={[{ date: FROM, averageScore: 4, scoreCount: 1 }]}
        from={FROM}
        to={FROM}
        subject="Luna"
      />,
    );
    expect(circles()).toHaveLength(1);
    expect(Number(circles()[0]?.getAttribute('cx'))).not.toBeNaN();
  });

  it('el orden de los datos recibidos no altera el dibujo', () => {
    render(<ScoreChart points={[...POINTS].reverse()} from={FROM} to={TO} subject="Luna" />);
    expect(screen.getAllByTestId('chart-line')).toHaveLength(1);
  });
});

describe('ScoreTable (alternativa tabular)', () => {
  it('lista los mismos datos, un día por fila, con su media y su número de puntuaciones', () => {
    render(<ScoreTable points={POINTS} subject="Luna" />);
    const table = screen.getByRole('table', {
      name: 'Puntuación media diaria de Luna',
      hidden: true,
    });
    const rows = within(table).getAllByRole('row', { hidden: true }).slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      '26 oct 20262,333',
      '27 oct 20263' + '1',
      '30 oct 20260' + '2',
    ]);
    expect(screen.getByText('Ver los datos de la gráfica en una tabla')).toBeTruthy();
  });
});

describe('ScoreChart: presencia y adaptación', () => {
  it('cada punto lleva un halo claro (los puntos aislados también se identifican)', () => {
    const { container } = render(<ScoreChart points={POINTS} from={FROM} to={TO} subject="Luna" />);
    expect(container.querySelectorAll('circle.fill-brand-100')).toHaveLength(3);
    // Línea y puntos usan los colores de la marca.
    expect(screen.getAllByTestId('chart-point')[0]?.getAttribute('class')).toContain(
      'fill-brand-700',
    );
    expect(screen.getAllByTestId('chart-line')[0]?.getAttribute('class')).toContain(
      'stroke-brand-700',
    );
  });

  it('el eje vertical tiene rejilla y bandas por nivel (de 0 a 4)', () => {
    const { container } = render(<ScoreChart points={POINTS} from={FROM} to={TO} subject="Luna" />);
    expect(container.querySelectorAll('line')).toHaveLength(5);
    expect(container.querySelectorAll('rect')).toHaveLength(2);
  });

  it('el ancho sale del contenedor y el texto de los ejes mantiene su tamaño real', () => {
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = () =>
      ({ width: 320, height: 0, top: 0, left: 0, right: 320, bottom: 0, x: 0, y: 0 }) as DOMRect;
    try {
      const { container } = render(
        <ScoreChart points={POINTS} from={FROM} to={TO} subject="Luna" />,
      );
      const svg = container.querySelector('svg') as SVGElement;
      expect(svg.getAttribute('width')).toBe('320');
      expect(svg.getAttribute('viewBox')).toBe('0 0 320 280');
      // Sin escalado: los textos conservan los 12 px (no se encogen con el SVG).
      expect(container.querySelector('text')?.getAttribute('class')).toContain('text-[12px]');
    } finally {
      Element.prototype.getBoundingClientRect = original;
    }
  });

  it('en un ancho estrecho caben menos marcas de fecha que en uno ancho', () => {
    const original = Element.prototype.getBoundingClientRect;
    const ticksFor = (width: number): number => {
      Element.prototype.getBoundingClientRect = () => ({ width }) as DOMRect;
      const { container, unmount } = render(
        <ScoreChart points={POINTS} from="2026-10-05" to="2026-11-04" subject="Luna" />,
      );
      const count = Array.from(container.querySelectorAll('text')).filter((t) =>
        /\d+ (oct|nov)/.test(t.textContent ?? ''),
      ).length;
      unmount();
      return count;
    };
    try {
      expect(ticksFor(320)).toBeLessThan(ticksFor(900));
      expect(ticksFor(320)).toBeGreaterThanOrEqual(2);
    } finally {
      Element.prototype.getBoundingClientRect = original;
    }
  });

  it('un 0 real se dibuja en el eje; un día sin registros no tiene punto', () => {
    render(<ScoreChart points={POINTS} from={FROM} to={TO} subject="Luna" />);
    expect(screen.getAllByTestId('chart-point')).toHaveLength(3);
    expect(
      screen.getByText('30 oct 2026: media 0 (2 puntuaciones)', { selector: 'title' }),
    ).toBeTruthy();
  });
});
