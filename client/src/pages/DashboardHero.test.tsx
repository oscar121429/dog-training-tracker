// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import * as petsService from '../services/pets';
import * as statsService from '../services/stats';
import * as logsService from '../services/trainingLogs';
import { LOG, PET, SESSION, deferred, mockViewport, renderApp } from '../testing/helpers';

// Rediseño del Inicio: tarjeta principal de la mascota activa, tarjetas de actividad y progreso más
// compactas, actividad reciente con ScoreBadge y estados vacíos. Los datos y las llamadas a la API
// (estadísticas e historial, sin endpoints nuevos) se prueban en DashboardOverview.test.tsx.

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/stats');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const stats = vi.mocked(statsService);
const logs = vi.mocked(logsService);

const OTHER = {
  ...PET,
  id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22',
  name: 'Bruno',
  breed: null,
  sex: null,
  weightKg: null,
};
const DATA = {
  from: '2026-10-05',
  to: '2026-11-04',
  series: [
    { date: '2026-10-29', averageScore: 2, scoreCount: 3 },
    { date: '2026-11-02', averageScore: 4, scoreCount: 2 },
  ],
  weeks: [],
};
const EMPTY = { from: '2026-10-05', to: '2026-11-04', series: [], weeks: [] };

let restoreViewport: (() => void) | null = null;

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET, OTHER] });
  stats.getPetStats.mockResolvedValue({ kind: 'ok', data: DATA });
  logs.listTrainingLogs.mockResolvedValue({
    kind: 'ok',
    data: { trainingLogs: [{ ...LOG, id: 'a1', score: 3, shift: 'manana' }], nextCursor: null },
  });
});

afterEach(() => {
  cleanup();
  restoreViewport?.();
  restoreViewport = null;
  vi.resetAllMocks();
});

const hero = async () => within(await screen.findByRole('region', { name: 'Luna' }));

describe('Inicio: tarjeta de la mascota activa', () => {
  it('da protagonismo a la mascota: avatar, nombre, datos y recuento de mascotas', async () => {
    renderApp('/app');
    const card = await hero();
    expect(card.getByRole('heading', { level: 2, name: 'Luna' })).toBeTruthy();
    expect(card.getByText('Mascota activa')).toBeTruthy();
    // Avatar provisional (huella): sin fotografía real todavía.
    expect(
      card.getByText('Mascota activa').closest('section')?.querySelector('svg'),
    ).not.toBeNull();
    expect(card.getByText('Border collie · Hembra · 12,5 kg')).toBeTruthy();
    expect(card.getByText(/^2 mascotas registradas\./)).toBeTruthy();
    expect(card.getByRole('link', { name: 'Ver mis mascotas' }).getAttribute('href')).toBe(
      '/app/mascotas',
    );
  });

  it('con pocos datos de la mascota muestra «Sin más datos»', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [OTHER] });
    renderApp('/app');
    expect(await screen.findByText('Sin más datos')).toBeTruthy();
    expect(screen.getByText(/^1 mascota registrada\./)).toBeTruthy();
  });

  it('ofrece Entrenar con la mascota y su ficha', async () => {
    renderApp('/app');
    const card = await hero();
    expect(card.getByRole('link', { name: 'Entrenar con Luna' }).getAttribute('href')).toBe(
      `/app/entrenar/${PET.id}`,
    );
    expect(card.getByRole('link', { name: 'Ver ficha' }).getAttribute('href')).toBe(
      `/app/mascotas/${PET.id}`,
    );
  });

  it('sigue a la mascota activa de la cabecera', async () => {
    renderApp('/app');
    await hero();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Mascota activa' }), {
      target: { value: OTHER.id },
    });
    const card = within(await screen.findByRole('region', { name: 'Bruno' }));
    expect(card.getByRole('link', { name: 'Entrenar con Bruno' }).getAttribute('href')).toBe(
      `/app/entrenar/${OTHER.id}`,
    );
    expect(screen.queryByRole('region', { name: 'Luna' })).toBeNull();
  });

  it('sin mascotas: estado vacío con la acción de añadir la primera, sin tarjeta de mascota', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
    renderApp('/app');
    expect(await screen.findByText('Todavía no hay mascotas registradas.')).toBeTruthy();
    expect(screen.queryByText('Mascota activa')).toBeNull();
    expect(
      screen.getByRole('link', { name: /Añadir mi primera mascota/ }).getAttribute('href'),
    ).toBe('/app/mascotas/nueva');
  });

  it('mientras cargan las mascotas muestra un estado de carga', async () => {
    const pending = deferred<Awaited<ReturnType<typeof petsService.listPets>>>();
    pets.listPets.mockReturnValue(pending.promise);
    renderApp('/app');
    expect((await screen.findAllByRole('status')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { level: 2, name: 'Luna' })).toBeNull();
    pending.resolve({ kind: 'ok', data: [PET] });
    expect(await screen.findByRole('heading', { level: 2, name: 'Luna' })).toBeTruthy();
  });

  it('si fallan las mascotas avisa y «Reintentar» las vuelve a pedir', async () => {
    pets.listPets.mockResolvedValueOnce({ kind: 'error' });
    renderApp('/app');
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Luna' })).toBeTruthy();
  });
});

describe('Inicio: actividad, progreso y actividad reciente', () => {
  it('actividad y progreso son dos tarjetas compactas, lado a lado también en móvil', async () => {
    renderApp('/app');
    await screen.findByText('2,8 / 4');
    const activity = screen.getByRole('region', { name: 'Actividad' });
    const progress = screen.getByRole('region', { name: 'Progreso' });
    expect(activity.parentElement).toBe(progress.parentElement);
    expect(activity.parentElement?.className).toContain('grid-cols-2');
    expect(within(activity).getByText('5')).toBeTruthy();
  });

  it('el progreso añade una barra de nivel con la media (0–4) además del número', async () => {
    renderApp('/app');
    await screen.findByText('2,8 / 4');
    const meter = screen.getByRole('meter', { name: 'Puntuación media de los últimos 30 días' });
    expect(meter.getAttribute('aria-valuenow')).toBe('2.8');
    expect(meter.getAttribute('aria-valuetext')).toBe('2,8 de 4');
  });

  it('sin puntuaciones no hay barra ni cifra: estado vacío honesto', async () => {
    stats.getPetStats.mockResolvedValue({ kind: 'ok', data: EMPTY });
    renderApp('/app');
    expect(await screen.findByText('Sin datos de progreso en los últimos 30 días.')).toBeTruthy();
    expect(screen.queryByRole('meter')).toBeNull();
    expect(screen.queryByText(/\/ 4/)).toBeNull();
  });

  it('los últimos entrenamientos usan ScoreBadge con la escala de color y el número visible', async () => {
    logs.listTrainingLogs.mockResolvedValue({
      kind: 'ok',
      data: {
        trainingLogs: [
          { ...LOG, id: 'a1', score: 0, exerciseName: 'Quieto' },
          { ...LOG, id: 'a2', score: 4, exerciseName: 'Junto' },
        ],
        nextCursor: null,
      },
    });
    renderApp('/app');
    const list = await screen.findByRole('list', { name: 'Últimos entrenamientos' });
    const badges = Array.from(list.querySelectorAll('[data-score]'));
    expect(badges.map((b) => b.getAttribute('data-score'))).toEqual(['0', '4']);
    expect(badges[0]?.className).toContain('bg-score-0');
    expect(badges[1]?.className).toContain('bg-score-4');
    // Un 0 real se ve como 0, no como ausencia de datos.
    expect(badges[0]?.textContent).toBe('Puntuación 0/4');
  });

  it('sin entrenamientos: estado vacío con acción para empezar a entrenar', async () => {
    logs.listTrainingLogs.mockResolvedValue({
      kind: 'ok',
      data: { trainingLogs: [], nextCursor: null },
    });
    renderApp('/app');
    expect(await screen.findByText('Todavía no hay actividad')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Empezar a entrenar' }).getAttribute('href')).toBe(
      `/app/entrenar/${PET.id}`,
    );
  });

  it('mantiene los accesos rápidos a Entrenar, Historial y Estadísticas', async () => {
    renderApp('/app');
    const quick = within(await screen.findByRole('region', { name: 'Accesos rápidos' }));
    expect(quick.getAllByRole('link').map((l) => l.textContent)).toEqual([
      'Entrenar',
      'Historial',
      'Estadísticas',
      'Añadir una mascota',
    ]);
  });
});

describe('Inicio en móvil', () => {
  it('conserva toda la información: tarjeta de la mascota, estadísticas y actividad reciente', async () => {
    restoreViewport = mockViewport(false);
    renderApp('/app');
    await hero();
    expect(await screen.findByText('2,8 / 4')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Últimos entrenamientos' })).toBeTruthy();
    // Los botones de la tarjeta ocupan el ancho disponible en móvil.
    const train = screen.getByRole('link', { name: 'Entrenar con Luna' });
    expect(train.className).toContain('max-sm:flex-1');
  });
});
