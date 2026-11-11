// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import * as petsService from '../services/pets';
import * as statsService from '../services/stats';
import * as logsService from '../services/trainingLogs';
import { LOG, PET, SESSION, deferred, renderApp } from '../testing/helpers';

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/stats');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const stats = vi.mocked(statsService);
const logs = vi.mocked(logsService);

// Actividad, progreso y actividad reciente de la mascota elegida en el Dashboard, con datos reales de
// las APIs que ya existen (estadísticas e historial).

const OTHER = { ...PET, id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22', name: 'Bruno' };
const EMPTY_STATS = { from: '2026-10-05', to: '2026-11-04', series: [], weeks: [] };
const DATA = {
  from: '2026-10-05',
  to: '2026-11-04',
  // 1 + 3 + 2 = 6 puntuaciones en 3 días; media ponderada (0·1 + 2·3 + 4·2) / 6 = 2,33.
  series: [
    { date: '2026-10-28', averageScore: 0, scoreCount: 1 },
    { date: '2026-10-29', averageScore: 2, scoreCount: 3 },
    { date: '2026-11-02', averageScore: 4, scoreCount: 2 },
  ],
  weeks: [],
};
const log = (overrides: Partial<typeof LOG>) => ({ ...LOG, ...overrides });
const LOGS = [
  log({ id: 'a1', exerciseName: 'Quieto', shift: 'manana', score: 3, trainedOn: '2026-11-02' }),
  log({ id: 'a2', exerciseName: 'Sentado', shift: null, score: 0, trainedOn: '2026-10-29' }),
  log({ id: 'a3', exerciseName: 'Junto', shift: 'noche', score: 4, trainedOn: '2026-10-28' }),
];

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET, OTHER] });
  stats.getPetStats.mockResolvedValue({ kind: 'ok', data: DATA });
  logs.listTrainingLogs.mockResolvedValue({
    kind: 'ok',
    data: { trainingLogs: LOGS, nextCursor: null },
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const card = (name: string) => within(screen.getByRole('region', { name }));

describe('Dashboard con datos', () => {
  it('muestra las puntuaciones, los días con actividad y la media de los últimos 30 días', async () => {
    renderApp('/app');
    expect(await screen.findByText('2,33 / 4')).toBeTruthy();
    expect(card('Actividad').getByText('6')).toBeTruthy();
    expect(
      card('Actividad').getByText(/puntuaciones en 3 días con actividad \(últimos 30 días\)/),
    ).toBeTruthy();
    expect(card('Progreso').getByText('Puntuación media de los últimos 30 días.')).toBeTruthy();

    // Pide los 30 días de la primera mascota con la API de estadísticas de siempre.
    const [petId, params] = stats.getPetStats.mock.calls[0] ?? [];
    expect(petId).toBe(PET.id);
    expect(params && Date.parse(params.to) - Date.parse(params.from)).toBe(30 * 86_400_000);
    expect(params?.exerciseId).toBeUndefined();
  });

  it('un 0 real cuenta en la media y no se confunde con la ausencia de datos', async () => {
    stats.getPetStats.mockResolvedValue({
      kind: 'ok',
      data: { ...DATA, series: [{ date: '2026-11-02', averageScore: 0, scoreCount: 2 }] },
    });
    renderApp('/app');
    expect(await screen.findByText('0 / 4')).toBeTruthy();
    expect(card('Actividad').getByText('2')).toBeTruthy();
  });

  it('desde Progreso se llega a la página de Estadísticas', async () => {
    renderApp('/app');
    await screen.findByText('2,33 / 4');
    const link = card('Progreso').getByRole('link', { name: 'Ver estadísticas' });
    expect(link.getAttribute('href')).toBe('/app/estadisticas');
    fireEvent.click(link);
    expect(await screen.findByRole('heading', { level: 1, name: 'Estadísticas' })).toBeTruthy();
  });

  it('el acceso rápido a Estadísticas también lleva a esa página', async () => {
    renderApp('/app');
    await screen.findByText('2,33 / 4');
    const quick = within(screen.getByRole('region', { name: 'Accesos rápidos' }));
    fireEvent.click(quick.getByRole('link', { name: 'Estadísticas' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Estadísticas' })).toBeTruthy();
  });

  it('Entrenar apunta a la mascota elegida', async () => {
    renderApp('/app');
    await screen.findByRole('list', { name: 'Últimos entrenamientos' });
    const quick = within(screen.getByRole('region', { name: 'Accesos rápidos' }));
    expect(quick.getByRole('link', { name: 'Entrenar' }).getAttribute('href')).toBe(
      `/app/entrenar/${PET.id}`,
    );
  });

  it('con varias mascotas se elige cuál ver en la cabecera y se recargan sus datos', async () => {
    renderApp('/app');
    await screen.findByText('2,33 / 4');
    fireEvent.change(screen.getByRole('combobox', { name: 'Mascota activa' }), {
      target: { value: OTHER.id },
    });
    await screen.findByText(/Actividad y progreso de Bruno/);
    expect(stats.getPetStats.mock.calls.at(-1)?.[0]).toBe(OTHER.id);
    expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({ petId: OTHER.id, limit: 5 });
  });

  it('con una sola mascota no hay selector: la cabecera solo muestra su nombre', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET] });
    renderApp('/app');
    await screen.findByText('2,33 / 4');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByTestId('active-pet').textContent).toBe('Luna');
  });
});

describe('Dashboard: actividad reciente', () => {
  it('lista los últimos entrenamientos con ejercicio, fecha, turno y puntuación', async () => {
    renderApp('/app');
    const list = await screen.findByRole('list', { name: 'Últimos entrenamientos' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]?.textContent).toBe('Quieto2 de noviembre de 2026MañanaPuntuación 3/4');
    // Sin turno → «Sin turno»; un 0 real se muestra como «0 de 4».
    expect(items[1]?.textContent).toBe('Sentado29 de octubre de 2026Sin turnoPuntuación 0/4');
    expect(items[2]?.textContent).toBe('Junto28 de octubre de 2026NochePuntuación 4/4');
    expect(logs.listTrainingLogs).toHaveBeenCalledWith({ petId: PET.id, limit: 5 });
    expect(screen.getByRole('link', { name: 'Ver todo el historial' }).getAttribute('href')).toBe(
      '/app/historial',
    );
    expect(screen.queryByText('Todavía no hay actividad')).toBeNull();
  });

  it('sin entrenamientos: estado vacío claro', async () => {
    logs.listTrainingLogs.mockResolvedValue({
      kind: 'ok',
      data: { trainingLogs: [], nextCursor: null },
    });
    renderApp('/app');
    expect(await screen.findByText(/Cuando registres entrenamientos de Luna/)).toBeTruthy();
    expect(screen.getByText('Todavía no hay actividad')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Últimos entrenamientos' })).toBeNull();
  });

  it('si falla muestra el aviso y «Reintentar» la recarga; las tarjetas no dependen de ella', async () => {
    logs.listTrainingLogs.mockResolvedValueOnce({ kind: 'error' });
    renderApp('/app');
    expect(await screen.findByText('No hemos podido cargar la actividad reciente.')).toBeTruthy();
    expect(await screen.findByText('2,33 / 4')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('list', { name: 'Últimos entrenamientos' })).toBeTruthy();
    expect(logs.listTrainingLogs).toHaveBeenCalledTimes(2);
  });
});

describe('Dashboard sin actividad, carga y errores', () => {
  it('sin puntuaciones: estados vacíos honestos, sin ceros ni cifras', async () => {
    stats.getPetStats.mockResolvedValue({ kind: 'ok', data: EMPTY_STATS });
    renderApp('/app');
    expect(await screen.findByText('Sin puntuaciones en los últimos 30 días.')).toBeTruthy();
    expect(screen.getByText('Sin datos de progreso en los últimos 30 días.')).toBeTruthy();
    expect(card('Actividad').getByLabelText('Sin datos')).toBeTruthy();
    expect(card('Progreso').getByLabelText('Sin datos')).toBeTruthy();
    expect(screen.queryByText(/\/ 4/)).toBeNull();
  });

  it('muestra estados de carga mientras llegan los datos', async () => {
    const pendingStats = deferred<Awaited<ReturnType<typeof statsService.getPetStats>>>();
    const pendingLogs = deferred<Awaited<ReturnType<typeof logsService.listTrainingLogs>>>();
    stats.getPetStats.mockReturnValue(pendingStats.promise);
    logs.listTrainingLogs.mockReturnValue(pendingLogs.promise);
    renderApp('/app');
    expect(await screen.findByText('Cargando actividad…')).toBeTruthy();
    expect(screen.getByText('Cargando progreso…')).toBeTruthy();
    expect(screen.getByText('Cargando actividad reciente…')).toBeTruthy();

    pendingStats.resolve({ kind: 'ok', data: DATA });
    pendingLogs.resolve({ kind: 'ok', data: { trainingLogs: LOGS, nextCursor: null } });
    expect(await screen.findByText('2,33 / 4')).toBeTruthy();
    expect(screen.queryByText('Cargando actividad…')).toBeNull();
  });

  it('si fallan las estadísticas avisa sin inventar cifras y «Reintentar progreso» las vuelve a pedir', async () => {
    stats.getPetStats.mockResolvedValueOnce({ kind: 'error' });
    renderApp('/app');
    expect(await screen.findByText('No hemos podido cargar la actividad.')).toBeTruthy();
    expect(screen.getByText('No hemos podido cargar el progreso.')).toBeTruthy();
    expect(card('Actividad').getByLabelText('Sin datos')).toBeTruthy();
    // La actividad reciente es independiente y sigue mostrándose.
    expect(await screen.findByRole('list', { name: 'Últimos entrenamientos' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar progreso' }));
    expect(await screen.findByText('2,33 / 4')).toBeTruthy();
    expect(stats.getPetStats).toHaveBeenCalledTimes(2);
  });

  it('sin mascotas no pide estadísticas ni actividad y lo explica', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
    renderApp('/app');
    expect(await screen.findByText('Todavía no hay mascotas registradas.')).toBeTruthy();
    expect(screen.getAllByText('Añade una mascota para ver su actividad.')).toHaveLength(3);
    expect(stats.getPetStats).not.toHaveBeenCalled();
    expect(logs.listTrainingLogs).not.toHaveBeenCalled();
  });
});
