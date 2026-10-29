// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Exercise } from '@dog-training/shared';
import type { ApiOutcome } from '../services/api';
import * as authService from '../services/auth';
import * as exercisesService from '../services/exercises';
import * as petsService from '../services/pets';
import * as trainingLogsService from '../services/trainingLogs';
import {
  CUSTOM_EXERCISE,
  GLOBAL_EXERCISE,
  LOG,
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
const trainingLogs = vi.mocked(trainingLogsService);

const OTHER_GLOBAL = {
  ...GLOBAL_EXERCISE,
  id: '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b03',
  name: 'Habituación a personas',
  category: 'socializacion' as const,
  levels: GLOBAL_EXERCISE.levels.slice(0, 2),
};
const CATALOG = [GLOBAL_EXERCISE, OTHER_GLOBAL, CUSTOM_EXERCISE];
const GLOBAL_PATH = `/app/ejercicios/${GLOBAL_EXERCISE.id}`;
const CUSTOM_PATH = `/app/ejercicios/${CUSTOM_EXERCISE.id}`;

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
  trainingLogs.listTrainingLogs.mockResolvedValue({
    kind: 'ok',
    data: { trainingLogs: [], nextCursor: null },
  });
  exercises.listExercises.mockResolvedValue({ kind: 'ok', data: CATALOG });
  exercises.getExercise.mockImplementation(async (id) => {
    const found = CATALOG.find((exercise) => exercise.id === id);
    return found ? { kind: 'ok', data: found } : { kind: 'not_found' };
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('listado del catálogo', () => {
  it('muestra carga, y después el catálogo predefinido y los ejercicios propios diferenciados', async () => {
    const pending = deferred<ApiOutcome<Exercise[]>>();
    exercises.listExercises.mockReturnValue(pending.promise);
    renderApp('/app/ejercicios');

    expect(await screen.findByText('Cargando el catálogo…')).toBeTruthy();
    pending.resolve({ kind: 'ok', data: CATALOG });

    const globalSection = await screen.findByRole('region', { name: /Catálogo predefinido/ });
    const customSection = screen.getByRole('region', { name: /Mis ejercicios/ });
    expect(within(globalSection).getAllByText('Predefinido')).toHaveLength(2);
    expect(within(globalSection).getByText('Sentado')).toBeTruthy();
    expect(within(customSection).getByText('Personalizado')).toBeTruthy();
    expect(within(customSection).getByText('Giro propio')).toBeTruthy();
    expect(
      within(customSection)
        .getByRole('link', { name: /Giro propio/ })
        .getAttribute('href'),
    ).toBe(CUSTOM_PATH);
    expect(screen.getByRole('link', { name: /Crear ejercicio/ }).getAttribute('href')).toBe(
      '/app/ejercicios/nuevo',
    );
  });

  it('busca por nombre, filtra por categoría y dificultad, y permite quitar los filtros', async () => {
    renderApp('/app/ejercicios');
    await screen.findByRole('region', { name: /Catálogo predefinido/ });
    expect(screen.getByText('3 ejercicios')).toBeTruthy();

    type('Buscar por nombre', 'habituacion');
    expect(screen.getByText('1 ejercicio con los filtros aplicados')).toBeTruthy();
    expect(screen.queryByText('Sentado')).toBeNull();
    expect(screen.getByText('Habituación a personas')).toBeTruthy();

    type('Buscar por nombre', '');
    type('Categoría', 'correa');
    expect(screen.getByText('Giro propio')).toBeTruthy();
    expect(screen.queryByText('Sentado')).toBeNull();

    type('Categoría', '');
    type('Dificultad', 'avanzado');
    expect(screen.getByText('Sentado')).toBeTruthy();
    expect(screen.queryByText('Habituación a personas')).toBeNull();

    type('Categoría', 'soledad');
    expect(screen.getByText('Ningún ejercicio coincide con tu búsqueda')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Quitar filtros' }));
    expect(screen.getByText('3 ejercicios')).toBeTruthy();
  });

  it('sin ejercicios propios muestra el estado vacío con la acción de crear', async () => {
    exercises.listExercises.mockResolvedValue({ kind: 'ok', data: [GLOBAL_EXERCISE] });
    renderApp('/app/ejercicios');
    expect(await screen.findByText('Todavía no has creado ejercicios personalizados')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Crear mi primer ejercicio' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: /Mis ejercicios/ })).toBeNull();
  });

  it('ante un error avisa y permite reintentar', async () => {
    exercises.listExercises
      .mockResolvedValueOnce({ kind: 'error' })
      .mockResolvedValueOnce({ kind: 'ok', data: CATALOG });
    renderApp('/app/ejercicios');

    expect(await screen.findByText(/No hemos podido cargar los ejercicios/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('region', { name: /Catálogo predefinido/ })).toBeTruthy();
    expect(exercises.listExercises).toHaveBeenCalledTimes(2);
  });
});

describe('detalle', () => {
  it('un ejercicio predefinido muestra sus niveles pero no ofrece editar ni eliminar', async () => {
    renderApp(GLOBAL_PATH);
    expect(await screen.findByRole('heading', { name: 'Sentado' })).toBeTruthy();

    expect(screen.getByText('Predefinido')).toBeTruthy();
    for (const level of ['fácil', 'intermedio', 'avanzado']) {
      expect(screen.getByRole('heading', { name: `Nivel ${level}` })).toBeTruthy();
    }
    expect(screen.getByText('Instrucciones del nivel facil')).toBeTruthy();
    expect(screen.getByText('Criterio del nivel avanzado')).toBeTruthy();
    expect(screen.getByText(/no significa que lo domine en todos los contextos/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Editar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Eliminar ejercicio' })).toBeNull();
  });

  it('un ejercicio personalizado ofrece editar y eliminar', async () => {
    renderApp(CUSTOM_PATH);
    expect(await screen.findByRole('heading', { name: 'Giro propio' })).toBeTruthy();
    expect(screen.getByText('Personalizado')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Editar' }).getAttribute('href')).toBe(
      `${CUSTOM_PATH}/editar`,
    );
    expect(screen.getByRole('button', { name: 'Eliminar ejercicio' })).toBeTruthy();
  });

  it('un ejercicio inexistente o ajeno muestra "no encontrado"', async () => {
    renderApp('/app/ejercicios/otro-id');
    expect(await screen.findByText('Ejercicio no encontrado')).toBeTruthy();
  });

  it('un error de carga permite reintentar', async () => {
    exercises.getExercise
      .mockResolvedValueOnce({ kind: 'error' })
      .mockResolvedValueOnce({ kind: 'ok', data: GLOBAL_EXERCISE });
    renderApp(GLOBAL_PATH);
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { name: 'Sentado' })).toBeTruthy();
  });
});

describe('eliminar un ejercicio personalizado', () => {
  const openConfirmation = async () => {
    renderApp(CUSTOM_PATH);
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar ejercicio' }));
    return screen.findByRole('alertdialog');
  };

  it('pide confirmación y cancelar no elimina nada', async () => {
    const dialog = await openConfirmation();
    expect(within(dialog).getByText('¿Eliminar «Giro propio»?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(exercises.deleteExercise).not.toHaveBeenCalled();
  });

  it('al confirmar elimina con el token CSRF y vuelve al listado', async () => {
    exercises.deleteExercise.mockResolvedValue({ kind: 'ok', data: null });
    const dialog = await openConfirmation();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, eliminar' }));

    expect(await screen.findByRole('heading', { name: 'Ejercicios' })).toBeTruthy();
    expect(exercises.deleteExercise).toHaveBeenCalledWith(SESSION.csrfToken, CUSTOM_EXERCISE.id);
  });

  it('si el servidor falla, avisa y conserva el ejercicio', async () => {
    exercises.deleteExercise.mockResolvedValue({ kind: 'error' });
    const dialog = await openConfirmation();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, eliminar' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/No hemos podido eliminar/);
    expect(screen.getByRole('heading', { name: 'Giro propio' })).toBeTruthy();
  });

  it('si tiene sesiones registradas (409) lo explica sin decir que ha fallado el servidor', async () => {
    exercises.deleteExercise.mockResolvedValue({ kind: 'conflict' });
    const dialog = await openConfirmation();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, eliminar' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/tiene sesiones de entrenamiento registradas/);
    expect(alert.textContent).not.toMatch(/No hemos podido/);
    expect(screen.getByRole('heading', { name: 'Giro propio' })).toBeTruthy();
  });
});

describe('historial en la ficha del ejercicio', () => {
  it('lista las sesiones del ejercicio y permite registrar una con el ejercicio preseleccionado', async () => {
    trainingLogs.listTrainingLogs.mockResolvedValue({
      kind: 'ok',
      data: { trainingLogs: [LOG], nextCursor: null },
    });
    renderApp(GLOBAL_PATH);
    const list = await screen.findByRole('list', { name: 'Lista de sesiones' });
    expect(within(list).getByText('Luna · Nivel fácil')).toBeTruthy();
    expect(trainingLogs.listTrainingLogs).toHaveBeenCalledWith({ exerciseId: GLOBAL_EXERCISE.id });
    expect(screen.getByRole('link', { name: 'Registrar sesión' }).getAttribute('href')).toBe(
      `/app/historial/nueva?ejercicio=${GLOBAL_EXERCISE.id}`,
    );
  });
});

describe('crear un ejercicio personalizado', () => {
  const fillBasics = () => {
    type('Nombre *', '  Giro rápido ');
    type('Categoría *', 'correa');
  };

  it('valida en el cliente y no llama a la API con datos inválidos', async () => {
    renderApp('/app/ejercicios/nuevo');
    await screen.findByLabelText('Nombre *');

    fireEvent.click(screen.getByRole('button', { name: 'Guardar ejercicio' }));
    expect(await screen.findByText('El nombre es obligatorio')).toBeTruthy();
    expect(screen.getByText('La categoría no es válida')).toBeTruthy();
    expect(screen.getByText('Las instrucciones son obligatorias')).toBeTruthy();
    expect(screen.getByText('El criterio de éxito es obligatorio')).toBeTruthy();
    expect(exercises.createExercise).not.toHaveBeenCalled();

    // Sin ningún nivel incluido.
    fireEvent.click(screen.getByLabelText('Incluir nivel fácil'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar ejercicio' }));
    expect(await screen.findByText('Añade al menos un nivel')).toBeTruthy();
    expect(exercises.createExercise).not.toHaveBeenCalled();
  });

  it('crea el ejercicio con los niveles incluidos (de fácil a avanzado) y abre su ficha', async () => {
    exercises.createExercise.mockResolvedValue({ kind: 'ok', data: CUSTOM_EXERCISE });
    renderApp('/app/ejercicios/nuevo');
    await screen.findByLabelText('Nombre *');
    fillBasics();
    type('Descripción', 'Girar sin tirar');
    type(/^Instrucciones \(nivel fácil\)/, 'Gira y premia');
    type(/^Objetivo y criterio de éxito \(nivel fácil\)/, 'Te sigue 4 de 5 veces');
    fireEvent.click(screen.getByLabelText('Incluir nivel avanzado'));
    type(/^Instrucciones \(nivel avanzado\)/, 'Con distracciones');
    type(/^Objetivo y criterio de éxito \(nivel avanzado\)/, 'Te sigue con distracciones');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar ejercicio' }));

    expect(await screen.findByRole('heading', { name: 'Giro propio' })).toBeTruthy();
    const [csrf, input] = exercises.createExercise.mock.calls[0] ?? [];
    expect(csrf).toBe(SESSION.csrfToken);
    expect(input).toMatchObject({
      name: '  Giro rápido ',
      category: 'correa',
      description: 'Girar sin tirar',
      levels: [
        { difficulty: 'facil', instructions: 'Gira y premia' },
        { difficulty: 'avanzado', instructions: 'Con distracciones' },
      ],
    });
    expect(input).not.toHaveProperty('userId');
    expect(input).not.toHaveProperty('scope');
  });

  it('muestra los errores de nivel que devuelve el servidor en el campo correspondiente', async () => {
    exercises.createExercise.mockResolvedValue({
      kind: 'validation',
      fieldErrors: { 'levels.0.instructions': 'Las instrucciones son obligatorias' },
    });
    renderApp('/app/ejercicios/nuevo');
    await screen.findByLabelText('Nombre *');
    fillBasics();
    type(/^Instrucciones \(nivel fácil\)/, 'Algo');
    type(/^Objetivo y criterio de éxito \(nivel fácil\)/, 'Algo');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar ejercicio' }));

    expect(await screen.findByText('Revisa los campos marcados.')).toBeTruthy();
    expect(
      screen.getByLabelText(/^Instrucciones \(nivel fácil\)/).getAttribute('aria-invalid'),
    ).toBe('true');
  });

  it('avisa del límite de ejercicios personalizados', async () => {
    exercises.createExercise.mockResolvedValue({ kind: 'limit' });
    renderApp('/app/ejercicios/nuevo');
    await screen.findByLabelText('Nombre *');
    fillBasics();
    type(/^Instrucciones \(nivel fácil\)/, 'Algo');
    type(/^Objetivo y criterio de éxito \(nivel fácil\)/, 'Algo');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar ejercicio' }));

    expect((await screen.findAllByRole('alert'))[0]?.textContent).toMatch(
      /número máximo de ejercicios personalizados/,
    );
  });
});

describe('editar un ejercicio personalizado', () => {
  it('carga los datos, envía los cambios con PUT y vuelve a la ficha', async () => {
    exercises.updateExercise.mockResolvedValue({
      kind: 'ok',
      data: { ...CUSTOM_EXERCISE, name: 'Giro mejorado' },
    });
    renderApp(`${CUSTOM_PATH}/editar`);

    expect(await screen.findByLabelText('Nombre *')).toHaveProperty('value', 'Giro propio');
    expect(screen.getByLabelText('Categoría *')).toHaveProperty('value', 'correa');
    expect(screen.getByLabelText(/^Instrucciones \(nivel fácil\)/)).toHaveProperty(
      'value',
      'Instrucciones del nivel facil',
    );
    // Solo el nivel que ya tiene el ejercicio está incluido.
    expect(screen.getByLabelText('Incluir nivel intermedio')).toHaveProperty('checked', false);

    type('Nombre *', 'Giro mejorado');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(exercises.updateExercise).toHaveBeenCalledTimes(1));
    const [csrf, id, input] = exercises.updateExercise.mock.calls[0] ?? [];
    expect([csrf, id]).toEqual([SESSION.csrfToken, CUSTOM_EXERCISE.id]);
    expect(input).toMatchObject({ name: 'Giro mejorado', levels: [{ difficulty: 'facil' }] });
    expect(await screen.findByRole('heading', { name: 'Giro propio' })).toBeTruthy();
  });

  it('un ejercicio predefinido no se puede editar: no hay formulario', async () => {
    renderApp(`${GLOBAL_PATH}/editar`);
    expect(await screen.findByText('Ejercicio predefinido')).toBeTruthy();
    expect(screen.queryByLabelText('Nombre *')).toBeNull();
    expect(exercises.updateExercise).not.toHaveBeenCalled();
  });

  it('un ejercicio inexistente o ajeno muestra "no encontrado" sin formulario', async () => {
    renderApp('/app/ejercicios/otro-id/editar');
    expect(await screen.findByText('Ejercicio no encontrado')).toBeTruthy();
    expect(screen.queryByLabelText('Nombre *')).toBeNull();
  });
});
