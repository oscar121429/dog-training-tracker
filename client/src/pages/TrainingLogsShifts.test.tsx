// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TRAINING_SHIFTS,
  TRAINING_SHIFT_LABELS,
  trainingDateRange,
  type TrainingLog,
  type TrainingShift,
} from '@dog-training/shared';
import * as authService from '../services/auth';
import * as exercisesService from '../services/exercises';
import * as petsService from '../services/pets';
import * as trainingLogsService from '../services/trainingLogs';
import { CUSTOM_EXERCISE, GLOBAL_EXERCISE, LOG, PET, SESSION, renderApp } from '../testing/helpers';

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/exercises');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const exercises = vi.mocked(exercisesService);
const logs = vi.mocked(trainingLogsService);

const { min: MIN_DATE, max: TODAY } = trainingDateRange();

// Registros de ejemplo: uno por turno y uno heredado, sin turno (LOG).
const withShift = (shift: TrainingShift, index: number): TrainingLog => ({
  ...LOG,
  id: `9c1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b1${index}`,
  shift,
  notes: `Nota de ${shift}`,
});
const SHIFT_LOGS = TRAINING_SHIFTS.map(withShift);
const LEGACY: TrainingLog = { ...LOG, notes: 'Nota antigua' };

const page = (trainingLogs: TrainingLog[], nextCursor: string | null = null) =>
  ({ kind: 'ok', data: { trainingLogs, nextCursor } }) as const;

const sessionItems = () =>
  within(screen.getByRole('list', { name: 'Lista de sesiones' })).getAllByRole('listitem');
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET] });
  pets.getPet.mockResolvedValue({ kind: 'ok', data: PET });
  exercises.listExercises.mockResolvedValue({
    kind: 'ok',
    data: [GLOBAL_EXERCISE, CUSTOM_EXERCISE],
  });
  logs.listTrainingLogs.mockResolvedValue(page([]));
  logs.getTrainingLog.mockResolvedValue({ kind: 'ok', data: LOG });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('historial: turno de cada registro', () => {
  it('muestra la etiqueta de los cuatro turnos y «Sin turno» en los antiguos', async () => {
    logs.listTrainingLogs.mockResolvedValue(page([...SHIFT_LOGS, LEGACY]));
    renderApp('/app/historial');
    await screen.findByRole('list', { name: 'Lista de sesiones' });

    const items = sessionItems();
    expect(items).toHaveLength(5);
    TRAINING_SHIFTS.forEach((shift, index) => {
      const item = within(items[index] as HTMLElement);
      expect(item.getByText(TRAINING_SHIFT_LABELS[shift])).toBeTruthy();
      expect(item.queryByText('Sin turno')).toBeNull();
    });
    expect(within(items[4] as HTMLElement).getByText('Sin turno')).toBeTruthy();
  });

  it('el resto de la información del registro sigue mostrándose', async () => {
    logs.listTrainingLogs.mockResolvedValue(page([withShift('tarde', 1)]));
    renderApp('/app/historial');
    await screen.findByRole('list', { name: 'Lista de sesiones' });
    const item = within(sessionItems()[0] as HTMLElement);
    expect(item.getByText('28 de octubre de 2026')).toBeTruthy();
    expect(item.getByText('Luna · Sentado · Nivel fácil')).toBeTruthy();
    expect(item.getByText('4 de 4')).toBeTruthy();
    expect(item.getByText('Nota de tarde')).toBeTruthy();
    expect(item.getByRole('link', { name: /Ver/ })).toBeTruthy();
    expect(item.getByRole('link', { name: /Editar/ })).toBeTruthy();
  });

  it('en la ficha de una mascota también se ve el turno', async () => {
    logs.listTrainingLogs.mockResolvedValue(page([withShift('noche', 2)]));
    renderApp(`/app/mascotas/${PET.id}`);
    await screen.findByRole('list', { name: 'Lista de sesiones' });
    expect(within(sessionItems()[0] as HTMLElement).getByText('Noche')).toBeTruthy();
  });
});

describe('historial: filtro por turno', () => {
  it('ofrece Todos, Casa, Mañana, Tarde y Noche, y no «Sin turno»', async () => {
    renderApp('/app/historial');
    const select = (await screen.findByLabelText('Turno')) as HTMLSelectElement;
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Todos', 'Casa', 'Mañana', 'Tarde', 'Noche']);
    expect(select.value).toBe('');
  });

  it.each(TRAINING_SHIFTS)('filtra por «%s» pidiéndolo al servidor', async (shift) => {
    renderApp('/app/historial');
    await screen.findByLabelText('Turno');
    choose('Turno', shift);
    await waitFor(() => expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({ shift }));
  });

  it('sin turno seleccionado («Todos») no envía el parámetro y se piden registros con y sin turno', async () => {
    logs.listTrainingLogs.mockResolvedValue(page([...SHIFT_LOGS, LEGACY]));
    renderApp('/app/historial');
    await screen.findByRole('list', { name: 'Lista de sesiones' });
    expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({});
    expect(sessionItems()).toHaveLength(5);

    choose('Turno', 'manana');
    await waitFor(() =>
      expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({ shift: 'manana' }),
    );
    choose('Turno', '');
    await waitFor(() => expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({}));
  });

  it('no descarga todo el historial para filtrar: lo que se muestra es lo que devuelve el servidor', async () => {
    logs.listTrainingLogs.mockImplementation(async (filters) =>
      page(filters?.shift === 'casa' ? [SHIFT_LOGS[0] as TrainingLog] : [...SHIFT_LOGS, LEGACY]),
    );
    renderApp('/app/historial');
    await screen.findByRole('list', { name: 'Lista de sesiones' });
    choose('Turno', 'casa');
    await waitFor(() => expect(sessionItems()).toHaveLength(1));
    expect(within(sessionItems()[0] as HTMLElement).getByText('Nota de casa')).toBeTruthy();
    // Todas las llamadas fueron al servidor, sin paginar para filtrar en el cliente.
    expect(logs.listTrainingLogs).toHaveBeenCalledTimes(2);
  });

  it('se combina con mascota, ejercicio y fechas', async () => {
    renderApp('/app/historial');
    await screen.findByRole('option', { name: 'Luna' });
    await screen.findByRole('option', { name: 'Giro propio' });
    choose('Mascota', PET.id);
    choose('Ejercicio', GLOBAL_EXERCISE.id);
    choose('Turno', 'tarde');
    choose('Desde', '2026-10-01');
    choose('Hasta', '2026-10-28');
    await waitFor(() =>
      expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({
        petId: PET.id,
        exerciseId: GLOBAL_EXERCISE.id,
        shift: 'tarde',
        from: '2026-10-01',
        to: '2026-10-28',
      }),
    );
  });

  it('un filtro por turno sin resultados muestra que ninguna sesión coincide', async () => {
    renderApp('/app/historial');
    await screen.findByLabelText('Turno');
    choose('Turno', 'noche');
    expect(
      await screen.findByText('Ninguna sesión coincide con los filtros seleccionados.'),
    ).toBeTruthy();
  });

  it('«Limpiar filtros» también restablece el turno', async () => {
    renderApp('/app/historial');
    await screen.findByLabelText('Turno');
    expect(
      (screen.getByRole('button', { name: 'Limpiar filtros' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    choose('Turno', 'casa');
    await waitFor(() => expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({ shift: 'casa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    await waitFor(() => expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({}));
    expect(screen.getByLabelText('Turno')).toHaveProperty('value', '');
  });

  it('«Cargar más» conserva el filtro de turno y no duplica resultados', async () => {
    logs.listTrainingLogs.mockImplementation(async (filters) =>
      filters?.cursor === undefined
        ? page([SHIFT_LOGS[1] as TrainingLog], 'cursor-2')
        : page([SHIFT_LOGS[2] as TrainingLog]),
    );
    renderApp('/app/historial');
    await screen.findByLabelText('Turno');
    choose('Turno', 'manana');
    await screen.findByRole('button', { name: 'Cargar más sesiones' });
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más sesiones' }));
    await waitFor(() => expect(sessionItems()).toHaveLength(2));
    expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({ shift: 'manana', cursor: 'cursor-2' });
  });

  it('si el servidor falla con el filtro puesto lo avisa y permite reintentar', async () => {
    logs.listTrainingLogs.mockResolvedValue({ kind: 'error' });
    renderApp('/app/historial');
    await screen.findByLabelText('Turno');
    choose('Turno', 'casa');
    expect(
      await screen.findByText('No hemos podido cargar las sesiones. Inténtalo de nuevo.'),
    ).toBeTruthy();
    logs.listTrainingLogs.mockResolvedValue(page([SHIFT_LOGS[0] as TrainingLog]));
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(sessionItems()).toHaveLength(1));
  });

  it('eliminar un registro con turno sigue pidiendo confirmación y recarga con el filtro', async () => {
    logs.listTrainingLogs.mockResolvedValue(page([SHIFT_LOGS[0] as TrainingLog]));
    logs.deleteTrainingLog.mockResolvedValue({ kind: 'ok', data: null });
    renderApp('/app/historial');
    await screen.findByLabelText('Turno');
    choose('Turno', 'casa');
    await waitFor(() => expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({ shift: 'casa' }));
    fireEvent.click(await screen.findByRole('button', { name: /Eliminar/ }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, eliminar sesión' }));
    await waitFor(() =>
      expect(logs.deleteTrainingLog).toHaveBeenCalledWith(SESSION.csrfToken, SHIFT_LOGS[0]?.id),
    );
    await waitFor(() => expect(logs.listTrainingLogs.mock.calls.length).toBeGreaterThan(2));
    expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({ shift: 'casa' });
  });
});

describe('ficha del registro: turno', () => {
  it.each(TRAINING_SHIFTS)('muestra el turno «%s»', async (shift) => {
    const log = withShift(shift, 1);
    logs.getTrainingLog.mockResolvedValue({ kind: 'ok', data: log });
    renderApp(`/app/historial/${log.id}`);
    await screen.findByRole('heading', { name: 'Sesión de entrenamiento' });
    const term = screen.getByText('Turno');
    expect(
      within(term.parentElement as HTMLElement).getByText(TRAINING_SHIFT_LABELS[shift]),
    ).toBeTruthy();
  });

  it('un registro sin turno muestra «Sin turno»', async () => {
    renderApp(`/app/historial/${LOG.id}`);
    await screen.findByRole('heading', { name: 'Sesión de entrenamiento' });
    const term = screen.getByText('Turno');
    expect(within(term.parentElement as HTMLElement).getByText('Sin turno')).toBeTruthy();
  });
});

describe('edición de un registro con turno', () => {
  const SHIFT_LOG: TrainingLog = { ...withShift('manana', 1), trainedOn: TODAY };
  const EDIT = `/app/historial/${SHIFT_LOG.id}/editar`;
  const LOCKED = 'No se puede cambiar en un registro con turno.';

  beforeEach(() => {
    logs.getTrainingLog.mockResolvedValue({ kind: 'ok', data: SHIFT_LOG });
    logs.updateTrainingLog.mockResolvedValue({ kind: 'ok', data: SHIFT_LOG });
  });

  it('bloquea mascota, ejercicio y fecha, lo explica y deja editables nivel, puntuación y observaciones', async () => {
    renderApp(EDIT);
    expect(await screen.findByLabelText('Mascota *')).toHaveProperty('disabled', true);
    expect(screen.getByLabelText('Ejercicio *')).toHaveProperty('disabled', true);
    expect(screen.getByLabelText('Fecha *')).toHaveProperty('disabled', true);
    expect(screen.getAllByText(LOCKED)).toHaveLength(3);
    expect(
      screen.getByText(/solo se pueden cambiar el nivel, la puntuación y las observaciones/),
    ).toBeTruthy();
    const notice = screen.getByText('Turno:').parentElement as HTMLElement;
    expect(within(notice).getByText('Mañana')).toBeTruthy();

    expect(screen.getByLabelText('Nivel *')).toHaveProperty('disabled', false);
    expect(screen.getByLabelText('Observaciones')).toHaveProperty('disabled', false);
    for (const radio of screen.getAllByRole('radio')) {
      expect((radio as HTMLInputElement).disabled).toBe(false);
    }
    // Los valores guardados siguen visibles.
    expect(screen.getByLabelText('Mascota *')).toHaveProperty('value', PET.id);
    expect(screen.getByLabelText('Ejercicio *')).toHaveProperty('value', GLOBAL_EXERCISE.id);
    expect(screen.getByLabelText('Fecha *')).toHaveProperty('value', TODAY);
  });

  it('al guardar envía nivel, puntuación y observaciones nuevos con la mascota y la fecha originales', async () => {
    renderApp(EDIT);
    await screen.findByLabelText('Nivel *');
    const otherLevel = GLOBAL_EXERCISE.levels[1]?.id ?? '';
    choose('Nivel *', otherLevel);
    fireEvent.click(screen.getByLabelText(/Necesita ayuda parcial/));
    fireEvent.change(screen.getByLabelText('Observaciones'), { target: { value: 'Mejor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(logs.updateTrainingLog).toHaveBeenCalledTimes(1));
    expect(logs.updateTrainingLog).toHaveBeenCalledWith(SESSION.csrfToken, SHIFT_LOG.id, {
      petId: SHIFT_LOG.petId,
      levelId: otherLevel,
      trainedOn: SHIFT_LOG.trainedOn,
      score: 2,
      notes: 'Mejor',
    });
  });

  it('aunque se fuerce el valor de un control bloqueado, se envían los valores originales', async () => {
    pets.listPets.mockResolvedValue({
      kind: 'ok',
      data: [PET, { ...PET, id: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b99', name: 'Otro' }],
    });
    renderApp(EDIT);
    await screen.findByLabelText('Nivel *');
    choose('Mascota *', '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b99');
    choose('Fecha *', MIN_DATE);
    choose('Ejercicio *', CUSTOM_EXERCISE.id);
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(logs.updateTrainingLog).toHaveBeenCalledTimes(1));
    const input = logs.updateTrainingLog.mock.calls[0]?.[2];
    expect(input).toMatchObject({ petId: SHIFT_LOG.petId, trainedOn: SHIFT_LOG.trainedOn });
    expect(input).not.toHaveProperty('exerciseId');
    expect(input).not.toHaveProperty('shift');
    expect(input).not.toHaveProperty('userId');
  });

  it('un registro con turno de más de 30 días se puede corregir sin cambiar la fecha', async () => {
    const old: TrainingLog = { ...SHIFT_LOG, trainedOn: '2026-01-10' };
    logs.getTrainingLog.mockResolvedValue({ kind: 'ok', data: old });
    renderApp(EDIT);
    await screen.findByLabelText('Nivel *');
    fireEvent.click(screen.getByLabelText(/Necesita ayuda parcial/));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(logs.updateTrainingLog).toHaveBeenCalledTimes(1));
    expect(logs.updateTrainingLog.mock.calls[0]?.[2]).toMatchObject({ trainedOn: '2026-01-10' });
    expect(screen.queryByText(/anterior a 30 días/)).toBeNull();
  });

  it('valida igual que antes: sin puntuación no se llama a la API', async () => {
    renderApp(EDIT);
    await screen.findByLabelText('Nivel *');
    choose('Nivel *', '');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Nivel *').getAttribute('aria-invalid')).toBe('true'),
    );
    expect(logs.updateTrainingLog).not.toHaveBeenCalled();
  });

  it('un error del servidor se muestra y conserva lo escrito', async () => {
    logs.updateTrainingLog.mockResolvedValue({ kind: 'error' });
    renderApp(EDIT);
    await screen.findByLabelText('Nivel *');
    fireEvent.change(screen.getByLabelText('Observaciones'), { target: { value: 'texto' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(
      await screen.findByText('No hemos podido guardar la sesión. Inténtalo de nuevo.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Observaciones')).toHaveProperty('value', 'texto');
  });
});

describe('edición de un registro antiguo sin turno', () => {
  it('conserva el comportamiento anterior: todos los controles editables y sin avisos de turno', async () => {
    const recent: TrainingLog = { ...LEGACY, trainedOn: TODAY };
    logs.getTrainingLog.mockResolvedValue({ kind: 'ok', data: recent });
    renderApp(`/app/historial/${recent.id}/editar`);

    expect(await screen.findByLabelText('Mascota *')).toHaveProperty('disabled', false);
    expect(screen.getByLabelText('Ejercicio *')).toHaveProperty('disabled', false);
    expect(screen.getByLabelText('Fecha *')).toHaveProperty('disabled', false);
    expect(screen.queryByText('Turno:')).toBeNull();
    expect(screen.queryByText('No se puede cambiar en un registro con turno.')).toBeNull();
  });

  it('permite cambiar la fecha dentro del intervalo y la envía', async () => {
    const recent: TrainingLog = { ...LEGACY, trainedOn: TODAY };
    logs.getTrainingLog.mockResolvedValue({ kind: 'ok', data: recent });
    logs.updateTrainingLog.mockResolvedValue({ kind: 'ok', data: recent });
    renderApp(`/app/historial/${recent.id}/editar`);
    await screen.findByLabelText('Fecha *');
    choose('Fecha *', MIN_DATE);
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(logs.updateTrainingLog).toHaveBeenCalledTimes(1));
    expect(logs.updateTrainingLog.mock.calls[0]?.[2]).toMatchObject({ trainedOn: MIN_DATE });
  });

  it('rechaza una fecha fuera del intervalo sin llamar a la API', async () => {
    const recent: TrainingLog = { ...LEGACY, trainedOn: TODAY };
    logs.getTrainingLog.mockResolvedValue({ kind: 'ok', data: recent });
    renderApp(`/app/historial/${recent.id}/editar`);
    await screen.findByLabelText('Fecha *');
    choose('Fecha *', '2026-01-10');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('La fecha no puede ser anterior a 30 días')).toBeTruthy();
    expect(logs.updateTrainingLog).not.toHaveBeenCalled();
  });

  it('el alta de una sesión sigue sin turno y sin avisos', async () => {
    renderApp('/app/historial/nueva');
    expect(await screen.findByLabelText('Mascota *')).toHaveProperty('disabled', false);
    expect(screen.queryByText('Turno:')).toBeNull();
  });
});
