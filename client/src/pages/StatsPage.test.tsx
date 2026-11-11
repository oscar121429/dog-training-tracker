// @vitest-environment jsdom
import { addDaysToCalendarDate, type TrainingStats } from '@dog-training/shared';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { daysBetween, formatWeekRange } from '../lib/statsFormat';
import { todayInMadrid } from '../lib/trainingDate';
import * as authService from '../services/auth';
import * as exercisesService from '../services/exercises';
import * as petsService from '../services/pets';
import * as statsService from '../services/stats';
import {
  CUSTOM_EXERCISE,
  GLOBAL_EXERCISE,
  PET,
  SESSION,
  deferred,
  mockViewport,
  renderApp,
} from '../testing/helpers';

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/exercises');
vi.mock('../services/stats');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const exercises = vi.mocked(exercisesService);
const stats = vi.mocked(statsService);

const OTHER = { ...PET, id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22', name: 'Bruno' };

const TODAY = todayInMadrid();
const day = (back: number): string => addDaysToCalendarDate(TODAY, -back);
const MONDAY = '2026-10-26';

const DATA: TrainingStats = {
  from: day(30),
  to: TODAY,
  series: [
    { date: day(5), averageScore: 2.33, scoreCount: 3 },
    { date: day(4), averageScore: 0, scoreCount: 1 },
    { date: day(1), averageScore: 4, scoreCount: 2 },
  ],
  weeks: [
    { weekStart: MONDAY, activeDays: 2, scoreCount: 4, averageScore: 1.75 },
    { weekStart: '2026-11-02', activeDays: 1, scoreCount: 2, averageScore: 4 },
  ],
};

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET, OTHER] });
  exercises.listExercises.mockResolvedValue({
    kind: 'ok',
    data: [GLOBAL_EXERCISE, CUSTOM_EXERCISE],
  });
  stats.getPetStats.mockResolvedValue({ kind: 'ok', data: DATA });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const open = async () => {
  renderApp('/app/estadisticas');
  return screen.findByRole('heading', { level: 1, name: 'Estadísticas' });
};
const chart = () => screen.findByRole('img', { name: /Evolución de la puntuación media diaria/ });
const select = (name: string) => screen.getByRole('combobox', { name }) as HTMLSelectElement;
const lastParams = () => {
  const call = stats.getPetStats.mock.calls[stats.getPetStats.mock.calls.length - 1];
  return call as [string, { from: string; to: string; exerciseId?: string | undefined }];
};

describe('StatsPage: carga y estados', () => {
  it('muestra el estado de carga y después la gráfica y el resumen semanal', async () => {
    const pending = deferred<Awaited<ReturnType<typeof statsService.getPetStats>>>();
    stats.getPetStats.mockReturnValue(pending.promise);
    await open();
    expect(await screen.findByText('Cargando estadísticas…')).toBeTruthy();
    pending.resolve({ kind: 'ok', data: DATA });

    expect(await chart()).toBeTruthy();
    expect(screen.queryByText('Cargando estadísticas…')).toBeNull();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Evolución de las puntuaciones' }),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Resumen semanal' })).toBeTruthy();
  });

  it('por defecto: primera mascota, todos los ejercicios y últimos 30 días hasta hoy', async () => {
    await open();
    await chart();
    // La mascota la elige la cabecera (selector compartido), no la propia página.
    expect(select('Mascota activa').value).toBe(PET.id);
    expect(screen.queryByRole('combobox', { name: 'Mascota' })).toBeNull();
    expect(select('Ejercicio').value).toBe('');
    expect(select('Periodo').value).toBe('30');
    const [petId, params] = lastParams();
    expect(petId).toBe(PET.id);
    expect(params.to).toBe(TODAY);
    expect(daysBetween(params.from, params.to)).toBe(30);
    expect(params.exerciseId).toBeUndefined();
  });

  it('muestra el resumen semanal con días con actividad, puntuaciones y media', async () => {
    await open();
    await chart();
    const table = screen.getByRole('table', {
      name: 'Resumen semanal de actividad y puntuaciones',
    });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toBe(`${formatWeekRange(MONDAY)}24Media 1,75/4`);
    expect(rows[1]?.textContent).toBe(`${formatWeekRange('2026-11-02')}12Media 4/4`);
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Semana', 'Días con actividad', 'Puntuaciones', 'Media (0 a 4)']);
  });

  it('ofrece los datos de la gráfica en una tabla accesible', async () => {
    await open();
    await chart();
    const table = screen.getByRole('table', {
      name: /Puntuación media diaria de Luna/,
      hidden: true,
    });
    expect(within(table).getAllByRole('row', { hidden: true })).toHaveLength(4); // cabecera + 3 días
    expect(table.textContent).toContain('2,33');
    expect(screen.getByText('Ver los datos de la gráfica en una tabla')).toBeTruthy();
  });

  it('dibuja solo los días con datos: el 0 real aparece y los huecos no', async () => {
    await open();
    await chart();
    expect(screen.getAllByTestId('chart-point')).toHaveLength(3);
  });

  it('sin puntuaciones en el periodo: estado vacío, sin gráfica ni tablas', async () => {
    stats.getPetStats.mockResolvedValue({
      kind: 'ok',
      data: { ...DATA, series: [], weeks: [] },
    });
    await open();
    expect(await screen.findByText('No hay puntuaciones en este periodo')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByRole('table', { hidden: true })).toBeNull();
    // Los selectores siguen disponibles para cambiar de periodo.
    expect(select('Periodo')).toBeTruthy();
  });

  it('un error de carga muestra un aviso y «Reintentar» vuelve a pedir los datos', async () => {
    stats.getPetStats.mockResolvedValueOnce({ kind: 'error' });
    await open();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(
      screen.getByText('No hemos podido cargar las estadísticas. Inténtalo de nuevo.'),
    ).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await chart()).toBeTruthy();
    expect(stats.getPetStats).toHaveBeenCalledTimes(2);
  });

  it('una mascota no encontrada también se trata como error de carga', async () => {
    stats.getPetStats.mockResolvedValue({ kind: 'not_found' });
    await open();
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('si fallan las mascotas o el catálogo, muestra el aviso y no pide estadísticas', async () => {
    pets.listPets.mockResolvedValue({ kind: 'error' });
    await open();
    expect(
      await screen.findByText('No hemos podido cargar tus datos. Inténtalo de nuevo.'),
    ).toBeTruthy();
    expect(stats.getPetStats).not.toHaveBeenCalled();
    expect(screen.queryByRole('combobox', { name: 'Mascota' })).toBeNull();
  });

  it('sin mascotas: estado vacío con enlace para añadir la primera', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
    await open();
    expect(await screen.findByText('Aún no tienes mascotas')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /Añadir mi primera mascota/ }).getAttribute('href'),
    ).toBe('/app/mascotas/nueva');
    expect(stats.getPetStats).not.toHaveBeenCalled();
  });
});

describe('StatsPage: filtros', () => {
  it('el selector de la cabecera lista las mascotas y las estadísticas se recargan con la elegida', async () => {
    await open();
    await chart();
    expect(
      within(select('Mascota activa'))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Luna', 'Bruno']);

    fireEvent.change(select('Mascota activa'), { target: { value: OTHER.id } });
    await waitFor(() => expect(lastParams()[0]).toBe(OTHER.id));
    expect(await screen.findByRole('img', { name: /Bruno \(todos los ejercicios\)/ })).toBeTruthy();
  });

  it('el selector de ejercicio incluye «Todos los ejercicios» y el catálogo (propios marcados)', async () => {
    await open();
    await chart();
    expect(
      within(select('Ejercicio'))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Todos los ejercicios', 'Giro propio (propio)', 'Sentado']);
  });

  it('con un ejercicio seleccionado pide solo sus puntuaciones y lo indica', async () => {
    await open();
    await chart();
    fireEvent.change(select('Ejercicio'), { target: { value: GLOBAL_EXERCISE.id } });
    await waitFor(() => expect(lastParams()[1].exerciseId).toBe(GLOBAL_EXERCISE.id));
    expect(await screen.findByRole('img', { name: /Luna · Sentado/ })).toBeTruthy();
    expect(screen.getByText(/Puntuación de Luna · Sentado, de 0 a 4/)).toBeTruthy();

    // Volver a «Todos» quita el filtro.
    fireEvent.change(select('Ejercicio'), { target: { value: '' } });
    await waitFor(() => expect(lastParams()[1].exerciseId).toBeUndefined());
    expect(
      await screen.findByText(/Media diaria de Luna \(todos los ejercicios\), de 0 a 4/),
    ).toBeTruthy();
  });

  it('el selector de periodo cambia el intervalo (hasta el máximo de 366 días)', async () => {
    await open();
    await chart();
    expect(
      within(select('Periodo'))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Últimos 30 días', 'Últimos 90 días', 'Últimos 6 meses', 'Último año']);

    fireEvent.change(select('Periodo'), { target: { value: '365' } });
    await waitFor(() => {
      const { from, to } = lastParams()[1];
      expect(daysBetween(from, to) + 1).toBe(366);
    });
    fireEvent.change(select('Periodo'), { target: { value: '90' } });
    await waitFor(() => expect(daysBetween(lastParams()[1].from, lastParams()[1].to)).toBe(90));
    expect(await chart()).toBeTruthy();
  });

  it('al cambiar un filtro vuelve a mostrarse «Cargando» hasta recibir los nuevos datos', async () => {
    await open();
    await chart();
    const pending = deferred<Awaited<ReturnType<typeof statsService.getPetStats>>>();
    stats.getPetStats.mockReturnValue(pending.promise);
    fireEvent.change(select('Periodo'), { target: { value: '90' } });
    expect(await screen.findByText('Cargando estadísticas…')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    pending.resolve({ kind: 'ok', data: DATA });
    expect(await chart()).toBeTruthy();
  });
});

describe('StatsPage: navegación y protección', () => {
  it('la ruta /app/estadisticas existe y el menú la marca como activa', async () => {
    await open();
    const nav = screen.getByRole('navigation', { name: 'Navegación de la aplicación' });
    const link = within(nav).getByRole('link', { name: 'Estadísticas' });
    expect(link.getAttribute('href')).toBe('/app/estadisticas');
    expect(link.getAttribute('aria-current')).toBe('page');
  });

  it('sin sesión no se muestra la página ni se piden estadísticas', async () => {
    auth.fetchSession.mockResolvedValue({ kind: 'anonymous' });
    renderApp('/app/estadisticas');
    expect(
      await screen.findByRole('heading', { name: /Inicia sesión|Iniciar sesión/i }),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: 'Estadísticas' })).toBeNull();
    expect(stats.getPetStats).not.toHaveBeenCalled();
  });
});

describe('StatsPage: presentación', () => {
  it('muestra el resumen del periodo: puntuaciones, días con actividad y media con su escala', async () => {
    await open();
    await chart();
    const summary = within(screen.getByRole('region', { name: 'Resumen del periodo' }));
    // 3 + 1 + 2 = 6 puntuaciones en 3 días; media ponderada 2,5 (mismo cálculo que el Inicio).
    expect(summary.getByText('Puntuaciones').nextElementSibling?.textContent).toBe('6');
    expect(summary.getByText('Días con actividad').nextElementSibling?.textContent).toBe('3');
    const badge = summary
      .getByText('Media del periodo')
      .nextElementSibling?.querySelector('[data-average]');
    expect(badge?.getAttribute('data-average')).toBe('2.5');
    expect(badge?.className).toContain('bg-score-3');
  });

  it('el título es un único h1 y la mascota activa aparece junto a los filtros con su avatar', async () => {
    await open();
    await chart();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const ejercicio = screen.getByRole('combobox', { name: 'Ejercicio' });
    const card = ejercicio.closest('div.rounded-2xl') as HTMLElement;
    expect(within(card).getByText('Luna')).toBeTruthy();
    expect(within(card).getByText('Cambia de mascota en la cabecera.')).toBeTruthy();
    expect(card.querySelector('svg')).not.toBeNull();
  });

  it('los selectores van uno bajo otro en móvil y en dos columnas desde sm', async () => {
    await open();
    await chart();
    const grid = screen
      .getByRole('combobox', { name: 'Ejercicio' })
      .closest('div.grid') as HTMLElement;
    expect(grid.className).toContain('sm:grid-cols-2');
    expect(grid.className).not.toContain('grid-cols-3');
  });

  it('en móvil el resumen semanal son tarjetas, sin tabla', async () => {
    const restore = mockViewport(false);
    try {
      await open();
      await chart();
      expect(
        screen.getByRole('list', { name: 'Resumen semanal de actividad y puntuaciones' }),
      ).toBeTruthy();
      expect(
        screen.queryByRole('table', { name: 'Resumen semanal de actividad y puntuaciones' }),
      ).toBeNull();
    } finally {
      restore();
    }
  });

  it('sin puntuaciones: no hay resumen del periodo ni gráfica', async () => {
    stats.getPetStats.mockResolvedValue({ kind: 'ok', data: { ...DATA, series: [], weeks: [] } });
    await open();
    expect(await screen.findByText('No hay puntuaciones en este periodo')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Resumen del periodo' })).toBeNull();
  });
});
