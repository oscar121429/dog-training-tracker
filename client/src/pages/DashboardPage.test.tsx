// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatToday, greetingFor } from '../components/AppShell';
import * as authService from '../services/auth';
import * as petsService from '../services/pets';
import * as statsService from '../services/stats';
import * as logsService from '../services/trainingLogs';
import { PET, PRIVATE_TEXT, SESSION, renderApp } from '../testing/helpers';

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/stats');
vi.mock('../services/trainingLogs');
const service = vi.mocked(authService);
const pets = vi.mocked(petsService);
const stats = vi.mocked(statsService);
const logs = vi.mocked(logsService);

beforeEach(() => {
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
  stats.getPetStats.mockResolvedValue({ kind: 'ok', data: EMPTY_STATS });
  logs.listTrainingLogs.mockResolvedValue({
    kind: 'ok',
    data: { trainingLogs: [], nextCursor: null },
  });
  service.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

// Entradas del menú sin enlace (todavía no hay ninguna: Estadísticas ya existe).
const PENDING: string[] = [];

const EMPTY_STATS = { from: '2026-10-05', to: '2026-11-04', series: [], weeks: [] };

describe('Dashboard', () => {
  it('muestra la navegación: Inicio, Mis mascotas, Entrenar, Ejercicios, Historial y Estadísticas son enlaces', async () => {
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
    expect(within(nav).getByRole('link', { name: 'Estadísticas' }).getAttribute('href')).toBe(
      '/app/estadisticas',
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

    // Sin mascotas: estado vacío con la acción de añadir la primera; actividad y progreso, sin cifras.
    expect(await screen.findByText('Todavía no hay mascotas registradas.')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /Añadir mi primera mascota/ }).getAttribute('href'),
    ).toBe('/app/mascotas/nueva');
    expect(screen.getAllByText('Añade una mascota para ver su actividad.')).toHaveLength(3);
    expect(screen.getByText('Todavía no hay actividad')).toBeTruthy();
    expect(screen.getAllByLabelText('Sin datos')).toHaveLength(2);
    // Sin mascotas no se pide ninguna estadística ni actividad.
    expect(stats.getPetStats).not.toHaveBeenCalled();
    expect(logs.listTrainingLogs).not.toHaveBeenCalled();
  });

  it('los accesos rápidos son enlaces reales', async () => {
    renderApp('/app');
    await screen.findByText(PRIVATE_TEXT);

    const quick = within(screen.getByRole('region', { name: 'Accesos rápidos' }));
    expect(quick.getByRole('link', { name: 'Añadir una mascota' }).getAttribute('href')).toBe(
      '/app/mascotas/nueva',
    );
    expect(quick.getByRole('link', { name: 'Entrenar' }).getAttribute('href')).toBe(
      '/app/entrenar',
    );
    expect(quick.getByRole('link', { name: 'Historial' }).getAttribute('href')).toBe(
      '/app/historial',
    );
    expect(quick.getByRole('link', { name: 'Estadísticas' }).getAttribute('href')).toBe(
      '/app/estadisticas',
    );
  });

  it('la cabecera muestra la fecha, y la cuenta está en la barra lateral', async () => {
    renderApp('/app');
    await screen.findByText(PRIVATE_TEXT);

    expect(screen.getByText(formatToday(new Date()))).toBeTruthy();
    expect(screen.getByText(SESSION.user.email)).toBeTruthy();
    // El saludo ya no está en la cabecera; el menú móvil (hamburguesa) tampoco existe.
    expect(screen.queryByText(/^(Buenos días|Buenas tardes|Buenas noches)$/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Abrir menú' })).toBeNull();
  });

  it('una subruta privada desconocida vuelve al inicio, sin salir de la zona protegida', async () => {
    renderApp('/app/no-existe');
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
    // El recuento está en la tarjeta de la mascota activa, con el enlace a Mis mascotas.
    expect(await screen.findByText(/^2 mascotas registradas./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver mis mascotas' }).getAttribute('href')).toBe(
      '/app/mascotas',
    );
  });

  it('con una sola mascota usa el singular', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET] });
    renderApp('/app');
    expect(await screen.findByText(/^1 mascota registrada./)).toBeTruthy();
  });

  it('si no se pueden cargar, no inventa un número', async () => {
    pets.listPets.mockResolvedValue({ kind: 'error' });
    renderApp('/app');
    expect(
      (await screen.findAllByText('No hemos podido cargar tus mascotas.')).length,
    ).toBeGreaterThan(0);
    // Actividad y progreso, sin cifras inventadas; la tarjeta principal ofrece reintentar.
    expect(screen.getAllByLabelText('Sin datos')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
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
