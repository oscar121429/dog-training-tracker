// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LoadingState, Skeleton, SkeletonCard, SkeletonLines } from './Loading';

afterEach(cleanup);

describe('LoadingState', () => {
  it('anuncia el texto como estado y usa «Cargando…» por defecto', () => {
    render(<LoadingState />);
    expect(screen.getByRole('status').textContent).toBe('Cargando…');
  });

  it('admite un texto propio', () => {
    render(<LoadingState label="Cargando tus mascotas…" />);
    expect(screen.getByRole('status', { name: '' }).textContent).toBe('Cargando tus mascotas…');
  });

  it('el indicador es decorativo y respeta prefers-reduced-motion', () => {
    render(<LoadingState />);
    const spinner = screen.getByTestId('loading-spinner');
    expect(spinner.getAttribute('aria-hidden')).toBe('true');
    expect(spinner.getAttribute('class')).toContain('animate-spin');
    expect(spinner.getAttribute('class')).toContain('motion-reduce:animate-none');
  });
});

describe('Skeleton', () => {
  it('es decorativo, discreto y sin animación con prefers-reduced-motion', () => {
    render(<Skeleton className="h-6 w-1/2" />);
    const block = screen.getByTestId('skeleton');
    expect(block.getAttribute('aria-hidden')).toBe('true');
    expect(block.className).toContain('animate-pulse');
    expect(block.className).toContain('motion-reduce:animate-none');
    expect(block.className).toContain('h-6');
    expect(block.className).toContain('w-1/2');
  });

  it('SkeletonLines: el número de líneas pedido, la última más corta', () => {
    render(<SkeletonLines lines={4} />);
    const lines = screen.getAllByTestId('skeleton');
    expect(lines).toHaveLength(4);
    expect(lines[3]?.className).toContain('w-2/3');
    expect(lines[0]?.className).toContain('w-full');
  });

  it('SkeletonLines con una sola línea no la acorta', () => {
    render(<SkeletonLines lines={1} />);
    expect(screen.getByTestId('skeleton').className).toContain('w-full');
  });

  it('SkeletonCard: contenedor ocupado con un aviso solo para lectores de pantalla', () => {
    const { container } = render(<SkeletonCard label="Cargando estadísticas…" lines={2} />);
    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('true');
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Cargando estadísticas…');
    expect(status.className).toContain('sr-only');
    // Título + 2 líneas.
    expect(screen.getAllByTestId('skeleton')).toHaveLength(3);
  });
});
