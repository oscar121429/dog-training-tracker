// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { Button, ButtonLink } from './Button';
import { PageHeader } from './PageHeader';

afterEach(cleanup);

const renderHeader = (props: Parameters<typeof PageHeader>[0]) =>
  render(
    <MemoryRouter>
      <PageHeader {...props} />
    </MemoryRouter>,
  );

describe('PageHeader', () => {
  it('muestra el título como h1', () => {
    renderHeader({ title: 'Mis mascotas' });
    expect(screen.getByRole('heading', { level: 1, name: 'Mis mascotas' })).toBeTruthy();
  });

  it('solo con título: sin descripción, acciones ni enlace de vuelta', () => {
    renderHeader({ title: 'Historial' });
    expect(screen.queryByTestId('page-actions')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('paragraph')).toBeNull();
  });

  it('muestra la descripción opcional', () => {
    renderHeader({ title: 'Historial', description: 'Las sesiones de tus mascotas.' });
    expect(screen.getByText('Las sesiones de tus mascotas.')).toBeTruthy();
  });

  it('muestra la acción principal y la secundaria, la principal la última', () => {
    renderHeader({
      title: 'Mis mascotas',
      secondaryAction: <Button variant="secondary">Importar</Button>,
      primaryAction: <ButtonLink to="/app/mascotas/nueva">Añadir mascota</ButtonLink>,
    });
    const actions = screen.getByTestId('page-actions');
    const items = Array.from(actions.children);
    expect(items.map((item) => item.textContent)).toEqual(['Importar', 'Añadir mascota']);
  });

  it('solo una acción también se muestra', () => {
    renderHeader({ title: 'X', primaryAction: <Button>Guardar</Button> });
    expect(
      within(screen.getByTestId('page-actions')).getByRole('button', { name: 'Guardar' }),
    ).toBeTruthy();
  });

  it('enlace de vuelta: lleva a su destino y su flecha es decorativa', () => {
    renderHeader({ title: 'Luna', back: { to: '/app/mascotas', label: 'Mis mascotas' } });
    const link = screen.getByRole('link', { name: 'Mis mascotas' });
    expect(link.getAttribute('href')).toBe('/app/mascotas');
    expect(link.querySelector('[aria-hidden="true"]')?.textContent).toBe('←');
  });

  it('el título largo se parte y las acciones pasan a otra línea en móvil', () => {
    renderHeader({
      title: 'Un nombre larguísimo de mascota que no debe desbordar la pantalla',
      primaryAction: <Button>Entrenar</Button>,
    });
    const title = screen.getByRole('heading', { level: 1 });
    expect(title.className).toContain('break-words');
    expect(title.parentElement?.className).toContain('min-w-0');
    const actions = screen.getByTestId('page-actions');
    expect(actions.className).toContain('flex-wrap');
    // Apilado en móvil, en fila desde sm.
    expect(actions.parentElement?.className).toContain('flex-col');
    expect(actions.parentElement?.className).toContain('sm:flex-row');
  });

  it('titleId se aplica al h1', () => {
    renderHeader({ title: 'Plan', titleId: 'plan-title' });
    expect(screen.getByRole('heading', { level: 1 }).getAttribute('id')).toBe('plan-title');
  });
});
