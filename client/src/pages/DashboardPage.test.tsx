// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatToday, greetingFor } from '../components/AppShell';
import * as authService from '../services/auth';
import * as petsService from '../services/pets';
import { PET, PRIVATE_TEXT, SESSION, renderApp } from '../testing/helpers';

vi.mock('../services/auth');
vi.mock('../services/pets');
const service = vi.mocked(authService);
const pets = vi.mocked(petsService);

beforeEach(() => {
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
  service.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const PENDING = ['Estadísticas'];

describe('Dashboard', () => {
  it('muestra la navegación: Inicio, Mis mascotas, Entrenar, Ejercicios e Historial son enlaces; el resto figura como pendiente', async () => {
    renderApp('/app');
    const nav = await screen.findByRole('navigation', { name: 'Navegación de la aplicación' });

    const home = within(nav).getByRole('link', { name: 'Inicio' });
    expect(home.getAttribute('href')).toBe('/app');
    expect(home.getAttribute('aria-current')).toBe('page');
    expect(within(nav).getByRole('link', { name: 'Mis mascotas' }).getAttribute('href')).toBe(
      '/app/mascotas',
    );
    expect(within(nav).getByRole('link', { name: 'Entrenar' }).getAttribute('href')).toBe(
      '/app/entrenar',
    );
    expect(within(nav).getByRole('link', { name: 'Ejercicios' }).getAttribute('href')).toBe(
      '/app/ejercicios',
    );
    expect(within(nav).getByRole('link', { name: 'Historial' }).getAttribute('href')).toBe(
      '/app/historial',
    );
    for (const label of PENDING) {
      expect(within(nav).queryByRole('link', { name: label })).toBeNull();
      const item = within(nav).getByText(label).closest('[aria-disabled="true"]');
      expect(item).not.toBeNull();
      expect(within(item as HTMLElement).getByText('Pronto')).toBeTruthy();
    }
  });

  it('muestra estados vacíos y ninguna cifra inventada', async () => {
    renderApp('/app');
    await screen.findByText(PRIVATE_TEXT);

    // Mascotas sí tiene datos reales (0 porque no hay ninguna); sesiones y progreso, no.
    expect(await screen.findByText('Todavía no hay mascotas registradas.')).toBeTruthy();
    expect(screen.getByText('0')).toBeTruthy();
    expect(screen.getByText('Aún no hay sesiones registradas.')).toBeTruthy();
    expect(screen.getByText('Sin datos de progreso todavía.')).toBeTruthy();
    expect(screen.getByText('Todavía no hay actividad')).toBeTruthy();
    expect(screen.getAllByLabelText('Sin datos')).toHaveLength(2);
  });

  it('los accesos a añadir mascota y registrar sesión son reales; el perfil sigue deshabilitado', async () => {
    renderApp('/app');
    await screen.findByText(PRIVATE_TEXT);

    expect(screen.getByRole('link', { name: /Añadir una mascota/ }).getAttribute('href')).toBe(
      '/app/mascotas/nueva',
    );
    expect(screen.getByRole('link', { name: /Registrar una sesión/ }).getAttribute('href')).toBe(
      '/app/historial/nueva',
    );
    expect(screen.queryByRole('button', { name: /Registrar una sesión/ })).toBeNull();
    expect((screen.getByRole('button', { name: /Mi perfil/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('muestra saludo, fecha y el usuario autenticado en la cabecera', async () => {
    renderApp('/app');
    await screen.findByText(PRIVATE_TEXT);

    expect(screen.getByText(/^(Buenos días|Buenas tardes|Buenas noches)$/)).toBeTruthy();
    expect(screen.getByText(formatToday(new Date()))).toBeTruthy();
    expect(screen.getByText(SESSION.user.email)).toBeTruthy();
  });

  it('el menú móvil se abre, enlaza y se cierra con Escape', async () => {
    renderApp('/app');
    await screen.findByText(PRIVATE_TEXT);
    expect(screen.getAllByRole('navigation', { name: 'Navegación de la aplicación' })).toHaveLength(
      1,
    );

    const open = screen.getByRole('button', { name: 'Abrir menú' });
    expect(open.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(open);
    expect(screen.getAllByRole('navigation', { name: 'Navegación de la aplicación' })).toHaveLength(
      2,
    );
    expect(screen.getByRole('button', { name: 'Abrir menú' }).getAttribute('aria-expanded')).toBe(
      'true',
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getAllByRole('navigation', { name: 'Navegación de la aplicación' })).toHaveLength(
      1,
    );
  });

  it('una subruta privada desconocida vuelve al inicio, sin salir de la zona protegida', async () => {
    renderApp('/app/estadisticas');
    expect(await screen.findByText(PRIVATE_TEXT)).toBeTruthy();
  });
});

describe('contador de mascotas', () => {
  it('muestra el número real de mascotas del usuario', async () => {
    pets.listPets.mockResolvedValue({
      kind: 'ok',
      data: [PET, { ...PET, id: PET.id.replace('5', '6') }],
    });
    renderApp('/app');
    expect(await screen.findByText('2 mascotas registradas.')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('con una sola mascota usa el singular', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET] });
    renderApp('/app');
    expect(await screen.findByText('1 mascota registrada.')).toBeTruthy();
  });

  it('si no se pueden cargar, no inventa un número', async () => {
    pets.listPets.mockResolvedValue({ kind: 'error' });
    renderApp('/app');
    expect(await screen.findByText('No hemos podido cargar tus mascotas.')).toBeTruthy();
    expect(screen.getAllByLabelText('Sin datos')).toHaveLength(3);
  });
});

describe('saludo y fecha', () => {
  it('el saludo depende de la hora', () => {
    expect(greetingFor(6)).toBe('Buenos días');
    expect(greetingFor(12)).toBe('Buenos días');
    expect(greetingFor(13)).toBe('Buenas tardes');
    expect(greetingFor(20)).toBe('Buenas tardes');
    expect(greetingFor(21)).toBe('Buenas noches');
    expect(greetingFor(3)).toBe('Buenas noches');
  });

  it('la fecha va en español y con mayúscula inicial', () => {
    expect(formatToday(new Date(2026, 9, 28))).toBe('Miércoles, 28 de octubre de 2026');
  });
});
