// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TRAINING_SCORES,
  TRAINING_SCORE_DESCRIPTIONS,
  trainingDateRange,
  type TrainingLog,
} from '@dog-training/shared';
import * as authService from '../services/auth';
import * as exercisesService from '../services/exercises';
import * as petsService from '../services/pets';
import * as trainingLogsService from '../services/trainingLogs';
import {
  CUSTOM_EXERCISE,
  GLOBAL_EXERCISE,
  LOG,
  PET,
  SESSION,
  deferred,
  renderApp,
} from '../testing/helpers';

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/exercises');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const exercises = vi.mocked(exercisesService);
const logs = vi.mocked(trainingLogsService);

const SECOND: TrainingLog = {
  ...LOG,
  id: '9c1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b02',
  exerciseName: 'Giro propio',
  difficulty: 'avanzado',
  score: 0,
  notes: null,
  trainedOn: '2026-10-20',
};
const { min: MIN_DATE, max: TODAY } = trainingDateRange();
const page = (trainingLogs: TrainingLog[], nextCursor: string | null = null) =>
  ({ kind: 'ok', data: { trainingLogs, nextCursor } }) as const;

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

// Las sesiones listadas (la barra lateral también tiene elementos de lista).
const sessionItems = () =>
  within(screen.getByRole('list', { name: 'Lista de sesiones' })).getAllByRole('listitem');

const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('acceso privado a /app/historial', () => {
  it('sin sesión redirige al inicio de sesión y no consulta sesiones de entrenamiento', async () => {
    auth.fetchSession.mockResolvedValue({ kind: 'anonymous' });
    renderApp('/app/historial');
    expect(await screen.findByRole('heading', { name: 'Iniciar sesión' })).toBeTruthy();
    expect(logs.listTrainingLogs).not.toHaveBeenCalled();
  });

  it('con sesión muestra la página y el elemento «Historial» del menú activo', async () => {
    renderApp('/app/historial');
    expect(await screen.findByRole('heading', { name: 'Historial' })).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Navegación de la aplicación' });
    expect(within(nav).getByRole('link', { name: 'Historial' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });
});

describe('historial general', () => {
  it('muestra carga, y después cada sesión con mascota, ejercicio, nivel, fecha, puntuación y observaciones', async () => {
    const pending = deferred<ReturnType<typeof page>>();
    logs.listTrainingLogs.mockReturnValue(pending.promise);
    renderApp('/app/historial');
    expect(await screen.findByText('Cargando las sesiones…')).toBeTruthy();
    pending.resolve(page([LOG, SECOND]));

    const list = await screen.findByRole('list', { name: 'Lista de sesiones' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    const first = within(items[0] as HTMLElement);
    expect(first.getByText('28 de octubre de 2026')).toBeTruthy();
    expect(first.getByText('Luna · Sentado · Nivel fácil')).toBeTruthy();
    expect(first.getByText('4 de 4')).toBeTruthy();
    expect(first.getByText('Cumple el criterio de éxito del nivel')).toBeTruthy();
    expect(first.getByText('Muy bien en casa')).toBeTruthy();
    expect(first.getByRole('link', { name: /Ver/ }).getAttribute('href')).toBe(
      `/app/historial/${LOG.id}`,
    );
    expect(first.getByRole('link', { name: /Editar/ }).getAttribute('href')).toBe(
      `/app/historial/${LOG.id}/editar`,
    );
    // Una puntuación 0 registrada se muestra como 0, y sin observaciones no se inventa nada.
    const second = within(items[1] as HTMLElement);
    expect(second.getByText('0 de 4')).toBeTruthy();
    expect(second.queryByText('Muy bien en casa')).toBeNull();
  });

  it('sin sesiones muestra el estado vacío y ninguna puntuación', async () => {
    renderApp('/app/historial');
    expect(
      await screen.findByText('Todavía no has registrado ninguna sesión de entrenamiento.'),
    ).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Lista de sesiones' })).toBeNull();
    expect(screen.queryByText(/de 4/)).toBeNull();
  });

  it('ante un error muestra el aviso y permite reintentar', async () => {
    logs.listTrainingLogs
      .mockResolvedValueOnce({ kind: 'error' })
      .mockResolvedValueOnce(page([LOG]));
    renderApp('/app/historial');
    expect(await screen.findByText(/No hemos podido cargar las sesiones/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('list', { name: 'Lista de sesiones' })).toBeTruthy();
  });

  it('un 401 vuelve a comprobar la sesión y redirige a /login', async () => {
    auth.fetchSession
      .mockResolvedValueOnce({ kind: 'authenticated', session: SESSION })
      .mockResolvedValueOnce({ kind: 'anonymous' });
    logs.listTrainingLogs.mockResolvedValue({ kind: 'unauthenticated' });
    renderApp('/app/historial');
    expect(await screen.findByRole('heading', { name: 'Iniciar sesión' })).toBeTruthy();
  });

  it('filtra por mascota, ejercicio y fechas, y consulta de nuevo con esos filtros', async () => {
    renderApp('/app/historial');
    await screen.findByText('Todavía no has registrado ninguna sesión de entrenamiento.');
    await screen.findByRole('option', { name: 'Luna' });
    await screen.findByRole('option', { name: 'Giro propio' });

    choose('Mascota', PET.id);
    choose('Ejercicio', GLOBAL_EXERCISE.id);
    choose('Desde', '2026-10-01');
    choose('Hasta', '2026-10-28');

    await waitFor(() =>
      expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({
        petId: PET.id,
        exerciseId: GLOBAL_EXERCISE.id,
        from: '2026-10-01',
        to: '2026-10-28',
      }),
    );
    expect(
      await screen.findByText('Ninguna sesión coincide con los filtros seleccionados.'),
    ).toBeTruthy();
  });

  it('«Limpiar filtros» restablece mascota, ejercicio y fechas y recarga la primera página', async () => {
    renderApp('/app/historial');
    await screen.findByText('Todavía no has registrado ninguna sesión de entrenamiento.');
    await screen.findByRole('option', { name: 'Luna' });
    const clear = screen.getByRole('button', { name: 'Limpiar filtros' }) as HTMLButtonElement;
    expect(clear.disabled).toBe(true);

    choose('Mascota', PET.id);
    choose('Ejercicio', GLOBAL_EXERCISE.id);
    choose('Desde', '2026-10-01');
    choose('Hasta', '2026-10-28');
    await waitFor(() => expect(clear.disabled).toBe(false));

    logs.listTrainingLogs.mockResolvedValue(page([LOG]));
    fireEvent.click(clear);

    expect(await screen.findByRole('list', { name: 'Lista de sesiones' })).toBeTruthy();
    expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({});
    expect(screen.getByLabelText('Mascota')).toHaveProperty('value', '');
    expect(screen.getByLabelText('Ejercicio')).toHaveProperty('value', '');
    expect(screen.getByLabelText('Desde')).toHaveProperty('value', '');
    expect(screen.getByLabelText('Hasta')).toHaveProperty('value', '');
    expect(clear.disabled).toBe(true);
  });

  it('no consulta si «Desde» es posterior a «Hasta» y lo explica', async () => {
    renderApp('/app/historial');
    await screen.findByText('Todavía no has registrado ninguna sesión de entrenamiento.');
    choose('Desde', '2026-10-28');
    await waitFor(() =>
      expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({ from: '2026-10-28' }),
    );
    const calls = logs.listTrainingLogs.mock.calls.length;
    choose('Hasta', '2026-10-01');
    expect((await screen.findByRole('alert')).textContent).toMatch(/no puede ser posterior/);
    expect(logs.listTrainingLogs).toHaveBeenCalledTimes(calls);
  });

  it('si el filtro apunta a algo que ya no existe (404) lo explica sin mostrar una lista vacía', async () => {
    renderApp('/app/historial');
    await screen.findByText('Todavía no has registrado ninguna sesión de entrenamiento.');
    await screen.findByRole('option', { name: 'Luna' });
    logs.listTrainingLogs.mockResolvedValue({ kind: 'not_found' });
    choose('Mascota', PET.id);
    expect(await screen.findByText(/del filtro ya no existe/)).toBeTruthy();
  });

  it('pagina con «Cargar más sesiones» usando el cursor y sin duplicar resultados', async () => {
    logs.listTrainingLogs
      .mockResolvedValueOnce(page([LOG], 'cursor-1'))
      .mockResolvedValueOnce(page([SECOND], null));
    renderApp('/app/historial');
    const more = await screen.findByRole('button', { name: 'Cargar más sesiones' });
    fireEvent.click(more);

    await waitFor(() => expect(sessionItems()).toHaveLength(2));
    expect(logs.listTrainingLogs).toHaveBeenLastCalledWith({ cursor: 'cursor-1' });
    expect(screen.queryByRole('button', { name: 'Cargar más sesiones' })).toBeNull();
  });

  it('si falla la carga de más sesiones conserva las ya cargadas y permite reintentar', async () => {
    logs.listTrainingLogs
      .mockResolvedValueOnce(page([LOG], 'cursor-1'))
      .mockResolvedValueOnce({ kind: 'error' })
      .mockResolvedValueOnce(page([SECOND], null));
    renderApp('/app/historial');
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar más sesiones' }));
    expect(await screen.findByText(/No hemos podido cargar más sesiones/)).toBeTruthy();
    expect(sessionItems()).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más sesiones' }));
    await waitFor(() => expect(sessionItems()).toHaveLength(2));
  });
});

describe('eliminar una sesión desde el historial', () => {
  const openConfirmation = async () => {
    logs.listTrainingLogs.mockResolvedValue(page([LOG]));
    renderApp('/app/historial');
    fireEvent.click(await screen.findByRole('button', { name: /Eliminar/ }));
    return screen.findByRole('alertdialog');
  };

  it('pide una confirmación que identifica la sesión y cancelar no elimina nada', async () => {
    const dialog = await openConfirmation();
    expect(dialog.textContent).toMatch(
      /¿Eliminar la sesión de Luna con «Sentado» del 28 de octubre de 2026\?/,
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(logs.deleteTrainingLog).not.toHaveBeenCalled();
  });

  it('al confirmar elimina con el token CSRF y recarga la lista', async () => {
    logs.deleteTrainingLog.mockResolvedValue({ kind: 'ok', data: null });
    const dialog = await openConfirmation();
    logs.listTrainingLogs.mockResolvedValue(page([]));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, eliminar sesión' }));

    expect(logs.deleteTrainingLog).toHaveBeenCalledWith(SESSION.csrfToken, LOG.id);
    expect(
      await screen.findByText('Todavía no has registrado ninguna sesión de entrenamiento.'),
    ).toBeTruthy();
  });

  it('si el servidor falla, avisa y conserva la sesión', async () => {
    logs.deleteTrainingLog.mockResolvedValue({ kind: 'error' });
    const dialog = await openConfirmation();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, eliminar sesión' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/No hemos podido eliminar/);
    expect(screen.getByRole('list', { name: 'Lista de sesiones' })).toBeTruthy();
  });
});

describe('formulario de sesión', () => {
  const FORM = '/app/historial/nueva';

  it('muestra las cinco puntuaciones con sus descripciones y no preselecciona ninguna', async () => {
    renderApp(FORM);
    await screen.findByLabelText('Mascota *');
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios).toHaveLength(5);
    expect(radios.some((radio) => radio.checked)).toBe(false);
    for (const score of TRAINING_SCORES) {
      expect(screen.getByLabelText(new RegExp(TRAINING_SCORE_DESCRIPTIONS[score]))).toBeTruthy();
    }
  });

  it('el nivel depende del ejercicio: deshabilitado al principio y con los niveles del ejercicio', async () => {
    renderApp(FORM);
    await screen.findByLabelText('Mascota *');
    expect((screen.getByLabelText('Nivel *') as HTMLSelectElement).disabled).toBe(true);

    choose('Ejercicio *', GLOBAL_EXERCISE.id);
    const level = screen.getByLabelText('Nivel *') as HTMLSelectElement;
    expect(level.disabled).toBe(false);
    expect(
      within(level)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Selecciona un nivel', 'Fácil', 'Intermedio', 'Avanzado']);

    // Al cambiar de ejercicio se limpia el nivel anterior (no puede quedar una combinación incoherente).
    choose('Nivel *', GLOBAL_EXERCISE.levels[1]?.id ?? '');
    choose('Ejercicio *', CUSTOM_EXERCISE.id);
    // El ejercicio personalizado solo tiene un nivel: se elige automáticamente.
    expect((screen.getByLabelText('Nivel *') as HTMLSelectElement).value).toBe(
      CUSTOM_EXERCISE.levels[0]?.id,
    );
  });

  it('la fecha admite solo de hace 30 días a hoy y por defecto es hoy', async () => {
    renderApp(FORM);
    const date = (await screen.findByLabelText('Fecha *')) as HTMLInputElement;
    expect(date.min).toBe(MIN_DATE);
    expect(date.max).toBe(TODAY);
    expect(date.value).toBe(TODAY);
  });

  it('valida en el cliente y no llama a la API si faltan datos', async () => {
    renderApp(FORM);
    await screen.findByLabelText('Mascota *');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar sesión' }));

    expect(await screen.findByText('Selecciona una puntuación')).toBeTruthy();
    for (const label of ['Mascota *', 'Ejercicio *', 'Nivel *']) {
      expect(screen.getByLabelText(label).getAttribute('aria-invalid')).toBe('true');
    }
    expect(logs.createTrainingLog).not.toHaveBeenCalled();

    choose('Fecha *', '2999-01-01');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar sesión' }));
    expect(await screen.findByText('La fecha no puede ser futura')).toBeTruthy();
    choose('Fecha *', '2000-01-01');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar sesión' }));
    expect(await screen.findByText('La fecha no puede ser anterior a 30 días')).toBeTruthy();
  });

  it('rechaza observaciones de más de 1.000 caracteres', async () => {
    renderApp(FORM);
    await screen.findByLabelText('Mascota *');
    choose('Observaciones', 'a'.repeat(1001));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar sesión' }));
    expect(
      await screen.findByText('Las observaciones no pueden superar los 1000 caracteres'),
    ).toBeTruthy();
  });

  it('crea la sesión con el token CSRF, sin userId ni exerciseId, y vuelve al historial', async () => {
    logs.createTrainingLog.mockResolvedValue({ kind: 'ok', data: LOG });
    renderApp(FORM);
    await screen.findByLabelText('Mascota *');

    choose('Mascota *', PET.id);
    choose('Ejercicio *', GLOBAL_EXERCISE.id);
    choose('Nivel *', GLOBAL_EXERCISE.levels[0]?.id ?? '');
    fireEvent.click(screen.getByLabelText(/No lo consigue, incluso con ayuda/));
    choose('Observaciones', '  Costó un poco ');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar sesión' }));

    expect(await screen.findByRole('heading', { name: 'Historial' })).toBeTruthy();
    expect(logs.createTrainingLog).toHaveBeenCalledTimes(1);
    const [csrf, input] = logs.createTrainingLog.mock.calls[0] ?? [];
    expect(csrf).toBe(SESSION.csrfToken);
    // La puntuación 0 es una puntuación real y se envía como 0.
    expect(input).toEqual({
      petId: PET.id,
      levelId: GLOBAL_EXERCISE.levels[0]?.id,
      trainedOn: TODAY,
      score: 0,
      notes: '  Costó un poco ',
    });
    expect(input).not.toHaveProperty('userId');
    expect(input).not.toHaveProperty('exerciseId');
  });

  it('muestra los errores de campo que devuelve el servidor', async () => {
    logs.createTrainingLog.mockResolvedValue({
      kind: 'validation',
      fieldErrors: { trainedOn: 'La fecha no puede ser futura' },
    });
    renderApp(FORM);
    await screen.findByLabelText('Mascota *');
    choose('Mascota *', PET.id);
    choose('Ejercicio *', CUSTOM_EXERCISE.id);
    fireEvent.click(screen.getByLabelText(/Cumple el criterio de éxito del nivel/));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar sesión' }));

    expect(await screen.findByText('La fecha no puede ser futura')).toBeTruthy();
    expect(screen.getByText('Revisa los campos marcados.')).toBeTruthy();
    expect(screen.getByLabelText('Fecha *').getAttribute('aria-invalid')).toBe('true');
  });

  it('un 404 (mascota o nivel ya inexistentes) no se presenta como un fallo del servidor', async () => {
    logs.createTrainingLog.mockResolvedValue({ kind: 'not_found' });
    renderApp(FORM);
    await screen.findByLabelText('Mascota *');
    choose('Mascota *', PET.id);
    choose('Ejercicio *', CUSTOM_EXERCISE.id);
    fireEvent.click(screen.getByLabelText(/Casi siempre lo consigue/));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar sesión' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/ya no existe/);
    expect(alert.textContent).not.toMatch(/No hemos podido/);
  });

  it('un error general permite reintentar sin perder lo escrito', async () => {
    logs.createTrainingLog.mockResolvedValueOnce({ kind: 'error' });
    renderApp(FORM);
    await screen.findByLabelText('Mascota *');
    choose('Mascota *', PET.id);
    choose('Ejercicio *', CUSTOM_EXERCISE.id);
    fireEvent.click(screen.getByLabelText(/Casi siempre lo consigue/));
    choose('Observaciones', 'texto');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar sesión' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/No hemos podido guardar/);
    expect(screen.getByLabelText('Observaciones')).toHaveProperty('value', 'texto');
  });

  it('preselecciona la mascota o el ejercicio indicados en la dirección', async () => {
    renderApp(`${FORM}?mascota=${PET.id}&ejercicio=${GLOBAL_EXERCISE.id}`);
    expect(await screen.findByLabelText('Mascota *')).toHaveProperty('value', PET.id);
    expect(screen.getByLabelText('Ejercicio *')).toHaveProperty('value', GLOBAL_EXERCISE.id);
    expect(screen.getByRole('link', { name: 'Cancelar' }).getAttribute('href')).toBe(
      `/app/mascotas/${PET.id}`,
    );
  });

  it('ignora una mascota preseleccionada que no es del usuario', async () => {
    renderApp(`${FORM}?mascota=6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22`);
    expect(await screen.findByLabelText('Mascota *')).toHaveProperty('value', '');
  });

  it('sin mascotas invita a añadir una', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
    renderApp(FORM);
    expect(await screen.findByText(/primero tienes que añadir una mascota/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Guardar sesión' })).toBeNull();
  });

  it('si no se pueden cargar las mascotas o los ejercicios lo avisa y permite reintentar', async () => {
    exercises.listExercises.mockResolvedValueOnce({ kind: 'error' });
    renderApp(FORM);
    expect(
      await screen.findByText(/No hemos podido cargar las mascotas y los ejercicios/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByLabelText('Mascota *')).toBeTruthy();
  });
});

describe('edición y ficha de una sesión', () => {
  const DETAIL = `/app/historial/${LOG.id}`;

  it('la ficha muestra todos los datos con las descripciones de la puntuación', async () => {
    renderApp(DETAIL);
    expect(await screen.findByRole('heading', { name: 'Sesión de entrenamiento' })).toBeTruthy();
    expect(screen.getByText('28 de octubre de 2026')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Luna' }).getAttribute('href')).toBe(
      `/app/mascotas/${PET.id}`,
    );
    expect(screen.getByRole('link', { name: 'Sentado' }).getAttribute('href')).toBe(
      `/app/ejercicios/${LOG.exerciseId}`,
    );
    expect(screen.getByText('Nivel fácil')).toBeTruthy();
    expect(screen.getByText(/Cumple el criterio de éxito del nivel/)).toBeTruthy();
    expect(screen.getByText('Muy bien en casa')).toBeTruthy();
  });

  it('una sesión inexistente o ajena muestra «no encontrada»', async () => {
    logs.getTrainingLog.mockResolvedValue({ kind: 'not_found' });
    renderApp(DETAIL);
    expect(await screen.findByText('Sesión no encontrada')).toBeTruthy();
  });

  it('eliminar desde la ficha pide confirmación y vuelve al historial', async () => {
    logs.deleteTrainingLog.mockResolvedValue({ kind: 'ok', data: null });
    renderApp(DETAIL);
    fireEvent.click(await screen.findByRole('button', { name: /Eliminar/ }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, eliminar sesión' }));
    expect(await screen.findByRole('heading', { name: 'Historial' })).toBeTruthy();
    expect(logs.deleteTrainingLog).toHaveBeenCalledWith(SESSION.csrfToken, LOG.id);
  });

  it('el formulario de edición carga los datos y envía los cambios con PUT', async () => {
    const recent: TrainingLog = { ...LOG, trainedOn: TODAY };
    logs.getTrainingLog.mockResolvedValue({ kind: 'ok', data: recent });
    logs.updateTrainingLog.mockResolvedValue({ kind: 'ok', data: { ...recent, score: 2 } });
    renderApp(`${DETAIL}/editar`);

    expect(await screen.findByLabelText('Mascota *')).toHaveProperty('value', PET.id);
    expect(screen.getByLabelText('Ejercicio *')).toHaveProperty('value', GLOBAL_EXERCISE.id);
    expect(screen.getByLabelText('Nivel *')).toHaveProperty('value', LOG.levelId);
    expect(screen.getByLabelText('Fecha *')).toHaveProperty('value', TODAY);
    expect(
      (screen.getByLabelText(/Cumple el criterio de éxito del nivel/) as HTMLInputElement).checked,
    ).toBe(true);
    expect(screen.getByLabelText('Observaciones')).toHaveProperty('value', 'Muy bien en casa');

    fireEvent.click(screen.getByLabelText(/Necesita ayuda parcial/));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(logs.updateTrainingLog).toHaveBeenCalledTimes(1));
    const [csrf, id, input] = logs.updateTrainingLog.mock.calls[0] ?? [];
    expect([csrf, id]).toEqual([SESSION.csrfToken, LOG.id]);
    expect(input).toMatchObject({ petId: PET.id, levelId: LOG.levelId, score: 2 });
    expect(await screen.findByRole('heading', { name: 'Sesión de entrenamiento' })).toBeTruthy();
  });

  describe('sesión de más de 30 días', () => {
    const OLD: TrainingLog = { ...LOG, trainedOn: '2020-01-01' };
    const openOld = async () => {
      logs.getTrainingLog.mockResolvedValue({ kind: 'ok', data: OLD });
      logs.updateTrainingLog.mockResolvedValue({ kind: 'ok', data: OLD });
      renderApp(`${DETAIL}/editar`);
      await screen.findByLabelText('Mascota *');
    };

    it('explica que se puede editar sin cambiar la fecha y guarda con la fecha original', async () => {
      await openOld();
      expect(screen.getByText(/tiene más de 30 días: puedes editar/)).toBeTruthy();
      expect(screen.getByLabelText('Fecha *')).toHaveProperty('value', '2020-01-01');

      fireEvent.click(screen.getByLabelText(/Necesita mucha ayuda/));
      choose('Observaciones', 'Corregida');
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

      await waitFor(() => expect(logs.updateTrainingLog).toHaveBeenCalledTimes(1));
      expect(logs.updateTrainingLog.mock.calls[0]?.[2]).toMatchObject({
        trainedOn: '2020-01-01',
        score: 1,
        notes: 'Corregida',
      });
    });

    it('si se cambia la fecha a otra antigua o a una futura, se rechaza sin llamar a la API', async () => {
      await openOld();
      choose('Fecha *', '2020-01-02');
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      expect(await screen.findByText('La fecha no puede ser anterior a 30 días')).toBeTruthy();

      choose('Fecha *', '2999-01-01');
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      expect(await screen.findByText('La fecha no puede ser futura')).toBeTruthy();
      expect(logs.updateTrainingLog).not.toHaveBeenCalled();
    });

    it('si se cambia la fecha a una dentro del intervalo, se envía', async () => {
      await openOld();
      choose('Fecha *', TODAY);
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      await waitFor(() => expect(logs.updateTrainingLog).toHaveBeenCalledTimes(1));
      expect(logs.updateTrainingLog.mock.calls[0]?.[2]).toMatchObject({ trainedOn: TODAY });
    });

    it('si el servidor rechaza la fecha lo muestra en el campo', async () => {
      await openOld();
      logs.updateTrainingLog.mockResolvedValue({
        kind: 'validation',
        fieldErrors: { trainedOn: 'La fecha no puede ser anterior a 30 días' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      expect(await screen.findByText('La fecha no puede ser anterior a 30 días')).toBeTruthy();
      expect(screen.getByLabelText('Fecha *').getAttribute('aria-invalid')).toBe('true');
    });
  });

  it('una sesión reciente no muestra el aviso de sesión antigua', async () => {
    logs.getTrainingLog.mockResolvedValue({ kind: 'ok', data: { ...LOG, trainedOn: TODAY } });
    renderApp(`${DETAIL}/editar`);
    await screen.findByLabelText('Mascota *');
    expect(screen.queryByText(/tiene más de 30 días/)).toBeNull();
    expect(screen.getByText(/Puedes registrar sesiones de hoy/)).toBeTruthy();
  });

  it('editar una sesión inexistente muestra «no encontrada» sin formulario', async () => {
    logs.getTrainingLog.mockResolvedValue({ kind: 'not_found' });
    renderApp(`${DETAIL}/editar`);
    expect(await screen.findByText('Sesión no encontrada')).toBeTruthy();
    expect(screen.queryByLabelText('Mascota *')).toBeNull();
  });
});

describe('volver al contexto de origen', () => {
  const PET_PATH = `/app/mascotas/${PET.id}`;
  const openFromPet = async (linkName: RegExp) => {
    logs.listTrainingLogs.mockResolvedValue(page([LOG]));
    renderApp(PET_PATH);
    // Se espera a la lista: la ficha de la mascota tiene su propio enlace «Editar».
    const list = await screen.findByRole('list', { name: 'Lista de sesiones' });
    fireEvent.click(within(list).getByRole('link', { name: linkName }));
  };

  it('«Ver» desde la ficha de la mascota ofrece volver a ella', async () => {
    await openFromPet(/^Ver/);
    expect(await screen.findByRole('heading', { name: 'Sesión de entrenamiento' })).toBeTruthy();
    const back = screen.getByRole('link', { name: '← Volver' });
    expect(back.getAttribute('href')).toBe(PET_PATH);
    fireEvent.click(back);
    expect(await screen.findByRole('heading', { name: 'Luna' })).toBeTruthy();
  });

  it('«Editar» desde la ficha de la mascota cancela y guarda volviendo a ella', async () => {
    await openFromPet(/^Editar/);
    await screen.findByLabelText('Mascota *');
    expect(screen.getByRole('link', { name: 'Cancelar' }).getAttribute('href')).toBe(PET_PATH);

    logs.updateTrainingLog.mockResolvedValue({ kind: 'ok', data: LOG });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByRole('heading', { name: 'Luna' })).toBeTruthy();
    expect(logs.updateTrainingLog).toHaveBeenCalledTimes(1);
  });

  it('desde la ficha del ejercicio vuelve al ejercicio', async () => {
    logs.listTrainingLogs.mockResolvedValue(page([LOG]));
    exercises.getExercise.mockResolvedValue({ kind: 'ok', data: GLOBAL_EXERCISE });
    renderApp(`/app/ejercicios/${GLOBAL_EXERCISE.id}`);
    const list = await screen.findByRole('list', { name: 'Lista de sesiones' });
    fireEvent.click(within(list).getByRole('link', { name: /^Ver/ }));
    const back = await screen.findByRole('link', { name: '← Volver' });
    expect(back.getAttribute('href')).toBe(`/app/ejercicios/${GLOBAL_EXERCISE.id}`);
  });

  it('el origen se conserva al pasar de la ficha de la sesión a su edición y al eliminarla', async () => {
    logs.deleteTrainingLog.mockResolvedValue({ kind: 'ok', data: null });
    await openFromPet(/^Ver/);
    fireEvent.click(await screen.findByRole('link', { name: 'Editar' }));
    expect((await screen.findByRole('link', { name: 'Cancelar' })).getAttribute('href')).toBe(
      PET_PATH,
    );
  });

  it('eliminar desde la ficha de la sesión vuelve al origen', async () => {
    logs.deleteTrainingLog.mockResolvedValue({ kind: 'ok', data: null });
    renderApp({ pathname: `/app/historial/${LOG.id}`, state: { from: PET_PATH } });
    fireEvent.click(await screen.findByRole('button', { name: /Eliminar/ }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Sí, eliminar sesión',
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Luna' })).toBeTruthy();
  });

  it('sin origen, o con un origen manipulado, se vuelve al historial', async () => {
    renderApp(`/app/historial/${LOG.id}`);
    expect((await screen.findByRole('link', { name: '← Historial' })).getAttribute('href')).toBe(
      '/app/historial',
    );
    cleanup();
    renderApp({
      pathname: `/app/historial/${LOG.id}`,
      state: { from: 'https://malo.example/app/x' },
    });
    expect((await screen.findByRole('link', { name: '← Historial' })).getAttribute('href')).toBe(
      '/app/historial',
    );
  });
});

describe('historial en la ficha de la mascota', () => {
  it('lista solo las sesiones de la mascota y ofrece registrar una con la mascota preseleccionada', async () => {
    logs.listTrainingLogs.mockResolvedValue(page([LOG]));
    renderApp(`/app/mascotas/${PET.id}`);
    const list = await screen.findByRole('list', { name: 'Lista de sesiones' });
    expect(logs.listTrainingLogs).toHaveBeenCalledWith({ petId: PET.id });
    // En la ficha de la mascota no se repite el nombre de la mascota.
    expect(within(list).getByText('Sentado · Nivel fácil')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Registrar sesión' }).getAttribute('href')).toBe(
      `/app/historial/nueva?mascota=${PET.id}`,
    );
  });

  it('sin sesiones muestra un estado vacío con el nombre de la mascota', async () => {
    renderApp(`/app/mascotas/${PET.id}`);
    expect(
      await screen.findByText('Todavía no has registrado ninguna sesión de Luna.'),
    ).toBeTruthy();
  });
});
