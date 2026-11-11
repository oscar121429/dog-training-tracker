// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AverageBadge, Badge, ScoreBadge, ScoreMeter, type BadgeTone } from './Badge';

afterEach(cleanup);

describe('Badge', () => {
  it('muestra su texto', () => {
    render(<Badge>Activo</Badge>);
    expect(screen.getByText('Activo')).toBeTruthy();
  });

  it('por defecto es neutro y cada tono tiene un estilo distinto', () => {
    const tones: BadgeTone[] = ['neutral', 'brand', 'accent', 'danger', 'info'];
    const classes = tones.map((tone) => {
      const { unmount } = render(<Badge tone={tone}>{tone}</Badge>);
      const value = screen.getByText(tone).className;
      unmount();
      return value;
    });
    expect(new Set(classes).size).toBe(5);
    render(<Badge>Sin tono</Badge>);
    expect(screen.getByText('Sin tono').className).toBe(classes[0]);
  });

  it('el tono de marca usa los tokens de marca', () => {
    render(<Badge tone="brand">Marca</Badge>);
    expect(screen.getByText('Marca').className).toContain('bg-brand-50');
    expect(screen.getByText('Marca').className).toContain('text-brand-800');
  });
});

describe('ScoreBadge', () => {
  it.each([0, 1, 2, 3, 4])('puntuación %i: el número está en el texto', (score) => {
    const { container } = render(<ScoreBadge score={score} />);
    expect(container.textContent).toContain(String(score));
    expect(container.firstElementChild?.getAttribute('data-score')).toBe(String(score));
  });

  it('el 0 se muestra como un 0 real, con su color y sin indicadores rellenos', () => {
    const { container } = render(<ScoreBadge score={0} />);
    expect(container.textContent).toBe('Puntuación 0');
    expect(container.firstElementChild?.className).toContain('bg-score-0');
    const filled = container.querySelectorAll('[data-testid="score-pips"] > span:not(.opacity-25)');
    expect(filled).toHaveLength(0);
  });

  it('usa una escala de color distinta y ordenada de 0 a 4', () => {
    const tones = [0, 1, 2, 3, 4].map((score) => {
      const { container, unmount } = render(<ScoreBadge score={score} />);
      const cls = container.firstElementChild?.className ?? '';
      unmount();
      return cls;
    });
    tones.forEach((cls, score) => {
      expect(cls).toContain(`bg-score-${score}`);
      expect(cls).toContain(`text-score-${score}-ink`);
    });
    expect(new Set(tones).size).toBe(5);
  });

  it('nunca depende solo del color: cuatro indicadores de nivel con tantos rellenos como la puntuación', () => {
    for (const score of [0, 1, 2, 3, 4]) {
      const { container, unmount } = render(<ScoreBadge score={score} />);
      const pips = container.querySelectorAll('[data-testid="score-pips"] > span');
      expect(pips).toHaveLength(4);
      const filled = Array.from(pips).filter((pip) => !pip.className.includes('opacity-25'));
      expect(filled).toHaveLength(score);
      expect(
        container.querySelector('[data-testid="score-pips"]')?.getAttribute('aria-hidden'),
      ).toBe('true');
      unmount();
    }
  });

  it('el nombre accesible es «Puntuación N» (y N/4 con showMax)', () => {
    const { container, rerender } = render(<ScoreBadge score={3} />);
    expect(container.textContent).toBe('Puntuación 3');
    rerender(<ScoreBadge score={3} showMax />);
    expect(container.textContent).toBe('Puntuación 3/4');
  });

  it.each([-1, 5, 2.5, Number.NaN, Infinity])(
    'un valor no válido (%s) no se pinta como puntuación ni como 0',
    (score) => {
      const { container } = render(<ScoreBadge score={score} />);
      expect(container.textContent).toBe('Sin puntuación—');
      expect(container.querySelector('[data-score]')).toBeNull();
      expect(container.firstElementChild?.className).not.toContain('bg-score-');
    },
  );
});

describe('AverageBadge', () => {
  it('muestra la media exacta con coma decimal, no el redondeo', () => {
    const { container } = render(<AverageBadge average={2.33} />);
    expect(container.textContent).toBe('Media 2,33/4');
    expect(container.firstElementChild?.getAttribute('data-average')).toBe('2.33');
  });

  it('el color y los indicadores siguen el nivel entero más cercano', () => {
    const cases: [number, number][] = [
      [0, 0],
      [0.49, 0],
      [0.5, 1],
      [2.33, 2],
      [3.6, 4],
      [4, 4],
    ];
    for (const [average, level] of cases) {
      const { container, unmount } = render(<AverageBadge average={average} />);
      const root = container.firstElementChild as HTMLElement;
      expect(root.getAttribute('data-level')).toBe(String(level));
      expect(root.className).toContain(`bg-score-${level}`);
      const pips = container.querySelectorAll('[data-testid="score-pips"] > span');
      expect(Array.from(pips).filter((pip) => !pip.className.includes('opacity-25'))).toHaveLength(
        level,
      );
      unmount();
    }
  });

  it('un 0 real se muestra como media 0 (no como ausencia de datos)', () => {
    const { container } = render(<AverageBadge average={0} />);
    expect(container.textContent).toBe('Media 0/4');
  });

  it.each([-0.1, 4.01, Number.NaN, Infinity])(
    'un valor no válido (%s) no se pinta como media',
    (value) => {
      const { container } = render(<AverageBadge average={value} />);
      expect(container.textContent).toBe('Sin media—');
      expect(container.querySelector('[data-average]')).toBeNull();
    },
  );

  it('la variante grande es más amplia', () => {
    const { container } = render(<AverageBadge average={3} large />);
    expect(container.firstElementChild?.className).toContain('px-3');
  });
});

describe('ScoreMeter', () => {
  it('es un indicador accesible con su valor y un ancho proporcional', () => {
    render(<ScoreMeter average={3} label="Puntuación media" />);
    const meter = screen.getByRole('meter', { name: 'Puntuación media' });
    expect(meter.getAttribute('aria-valuemin')).toBe('0');
    expect(meter.getAttribute('aria-valuemax')).toBe('4');
    expect(meter.getAttribute('aria-valuenow')).toBe('3');
    expect(meter.getAttribute('aria-valuetext')).toBe('3 de 4');
    expect(screen.getByTestId('meter-fill').getAttribute('style')).toContain('width: 75%');
  });

  it('acota los valores fuera de 0–4', () => {
    const { rerender } = render(<ScoreMeter average={9} label="m" />);
    expect(screen.getByTestId('meter-fill').getAttribute('style')).toContain('width: 100%');
    rerender(<ScoreMeter average={-2} label="m" />);
    expect(screen.getByTestId('meter-fill').getAttribute('style')).toContain('width: 0%');
  });
});
