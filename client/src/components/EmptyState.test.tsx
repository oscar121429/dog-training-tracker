// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Button } from './Button';
import { EmptyState } from './EmptyState';

afterEach(cleanup);

describe('EmptyState', () => {
  it('muestra título y descripción', () => {
    render(<EmptyState title="Sin mascotas" description="Añade a tu perro para empezar." />);
    expect(screen.getByRole('heading', { level: 2, name: 'Sin mascotas' })).toBeTruthy();
    expect(screen.getByText('Añade a tu perro para empezar.')).toBeTruthy();
  });

  it('sin icono, descripción ni acción solo queda el título', () => {
    const { container } = render(<EmptyState title="Nada por aquí" />);
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelectorAll('p')).toHaveLength(0);
  });

  it('con icono: es decorativo (aria-hidden)', () => {
    const { container } = render(<EmptyState title="Sin datos" icon="chart" />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
  });

  it('muestra la acción opcional', () => {
    render(<EmptyState title="Sin mascotas" action={<Button>Añadir mascota</Button>} />);
    expect(screen.getByRole('button', { name: 'Añadir mascota' })).toBeTruthy();
  });

  it('variante card (por defecto, borde discontinuo) e inline (sin marco)', () => {
    const { container, rerender } = render(<EmptyState title="A" />);
    expect(container.firstElementChild?.className).toContain('border-dashed');
    rerender(<EmptyState title="A" variant="inline" />);
    expect(container.firstElementChild?.className).not.toContain('border-dashed');
  });

  it('headingAs adapta el nivel del título', () => {
    const { rerender } = render(<EmptyState title="T" headingAs="h3" />);
    expect(screen.getByRole('heading', { level: 3, name: 'T' })).toBeTruthy();
    rerender(<EmptyState title="T" headingAs="p" />);
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByText('T').tagName).toBe('P');
  });

  it('titleId nombra la sección', () => {
    render(<EmptyState title="Sin datos" titleId="empty-title" />);
    expect(screen.getByRole('region', { name: 'Sin datos' })).toBeTruthy();
  });
});

describe('EmptyState: h1', () => {
  it('headingAs="h1" para las pantallas cuyo único contenido es el estado', () => {
    render(<EmptyState title="Mascota no encontrada" headingAs="h1" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Mascota no encontrada' })).toBeTruthy();
  });
});
