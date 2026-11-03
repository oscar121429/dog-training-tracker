// @vitest-environment jsdom
import { TRAINING_SHIFTS, type Exercise, type TrainingPlan } from '@dog-training/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import * as exercisesService from '../services/exercises';
import * as petsService from '../services/pets';
import * as planService from '../services/plan';
import * as trainingLogsService from '../services/trainingLogs';
import { GLOBAL_EXERCISE, PET, SESSION, renderApp } from '../testing/helpers';

// La ruta del editor del plan dentro de la aplicación real (rutas, RequireAuth, AppShell y router de
// datos); solo se simula la capa de servicios. El comportamiento del editor se prueba en
// PlanEditorPage.test.tsx.

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/exercises');
vi.mock('../services/plan');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const exercises = vi.mocked(exercisesService);
const plans = vi.mocked(planService);
const trainingLogs = vi.mocked(trainingLogsService);

const OTHER = { ...PET, id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22', name: 'Bruno', breed: null };
const DETAIL = `/app/mascotas/${PET.id}`;
const PLAN_PATH = `${DETAIL}/plan`;

const planOf = (list: Exercise[]): TrainingPlan => ({
  shifts: TRAINING_SHIFTS.map((shift) => ({ shift, enabled: true })),
  items: list.map((exercise, position) => ({
    id: `9a1f3b0e-2c0a-4a43-8d57-${String(position + 1).padStart(12, '0')}`,
    position,
    exercise,
  })),
});

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET, OTHER] });
  pets.getPet.mockImplementation(async (id) => ({
    kind: 'ok',
    data: id === OTHER.id ? OTHER : PET,
  }));
  exercises.listExercises.mockResolvedValue({ kind: 'ok', data: [GLOBAL_EXERCISE] });
  plans.getPlan.mockResolvedValue({ kind: 'ok', data: planOf([GLOBAL_EXERCISE]) });
  trainingLogs.listTrainingLogs.mockResolvedValue({
    kind: 'ok',
    data: { trainingLogs: [], nextCursor: null },
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const editorHeading = (name: string) =>
  screen.findByRole('heading', { level: 1, name: `Plan de entrenamiento de ${name}` });

describe('ruta /app/mascotas/:petId/plan', () => {
  it('carga el editor con el petId de la URL', async () => {
    renderApp(PLAN_PATH);
    expect(await editorHeading('Luna')).toBeTruthy();
    expect(pets.getPet).toHaveBeenCalledWith(PET.id);
    expect(plans.getPlan).toHaveBeenCalledWith(PET.id);
    expect(screen.getByRole('list', { name: 'Ejercicios del plan' })).toBeTruthy();
  });

  it('con otra mascota en la URL carga el plan de esa mascota, no el de otra', async () => {
    renderApp(`/app/mascotas/${OTHER.id}/plan`);
    expect(await editorHeading('Bruno')).toBeTruthy();
    expect(plans.getPlan).toHaveBeenCalledTimes(1);
    expect(plans.getPlan).toHaveBeenCalledWith(OTHER.id);
    expect(pets.getPet).not.toHaveBeenCalledWith(PET.id);
  });

  it('se muestra dentro del marco de la zona privada (menú y cierre de sesión)', async () => {
    renderApp(PLAN_PATH);
    await editorHeading('Luna');
    expect(screen.getByRole('navigation', { name: 'Navegación de la aplicación' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeTruthy();
  });

  it('una mascota inexistente o ajena muestra «Mascota no encontrada»', async () => {
    pets.getPet.mockResolvedValue({ kind: 'not_found' });
    plans.getPlan.mockResolvedValue({ kind: 'not_found' });
    renderApp(PLAN_PATH);
    expect(await screen.findByRole('heading', { name: 'Mascota no encontrada' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
  });

  it('sin sesión redirige al inicio de sesión sin pedir ningún dato privado', async () => {
    auth.fetchSession.mockResolvedValue({ kind: 'anonymous' });
    renderApp(PLAN_PATH);
    expect(await screen.findByRole('heading', { name: 'Iniciar sesión' })).toBeTruthy();
    expect(pets.getPet).not.toHaveBeenCalled();
    expect(plans.getPlan).not.toHaveBeenCalled();
    expect(exercises.listExercises).not.toHaveBeenCalled();
  });

  it('una subruta desconocida sigue redirigiendo al inicio de la zona privada', async () => {
    renderApp(`${PLAN_PATH}/otra`);
    expect(await screen.findByRole('heading', { name: 'Resumen de entrenamiento' })).toBeTruthy();
    expect(plans.getPlan).not.toHaveBeenCalled();
  });
});

describe('acceso desde la ficha de la mascota', () => {
  it('«Editar plan» enlaza con el plan de esa mascota', async () => {
    renderApp(DETAIL);
    await screen.findByRole('heading', { name: 'Luna' });
    expect(screen.getByRole('link', { name: 'Editar plan' }).getAttribute('href')).toBe(PLAN_PATH);
    // Los demás accesos de la ficha siguen igual.
    expect(screen.getByRole('link', { name: 'Editar' }).getAttribute('href')).toBe(
      `${DETAIL}/editar`,
    );
  });

  it('solo hay un enlace al plan y ninguno apunta a otra mascota', async () => {
    renderApp(DETAIL);
    await screen.findByRole('heading', { name: 'Luna' });
    const planLinks = screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('href')?.endsWith('/plan'));
    expect(planLinks).toHaveLength(1);
    expect(
      screen.queryAllByRole('link').some((l) => l.getAttribute('href')?.includes(OTHER.id)),
    ).toBe(false);
  });

  it('la ficha de otra mascota enlaza con su propio plan', async () => {
    renderApp(`/app/mascotas/${OTHER.id}`);
    await screen.findByRole('heading', { name: 'Bruno' });
    expect(screen.getByRole('link', { name: 'Editar plan' }).getAttribute('href')).toBe(
      `/app/mascotas/${OTHER.id}/plan`,
    );
  });

  it('pulsarlo abre el editor de esa mascota y «Volver a la ficha» regresa', async () => {
    renderApp(DETAIL);
    await screen.findByRole('heading', { name: 'Luna' });
    fireEvent.click(screen.getByRole('link', { name: 'Editar plan' }));

    expect(await editorHeading('Luna')).toBeTruthy();
    expect(plans.getPlan).toHaveBeenCalledWith(PET.id);

    fireEvent.click(screen.getByRole('link', { name: '← Volver a la ficha' }));
    expect(await screen.findByRole('heading', { name: 'Luna' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Editar plan' })).toBeTruthy();
  });
});

describe('protección de cambios sin guardar en la aplicación real', () => {
  const startEditing = async () => {
    renderApp(PLAN_PATH);
    await editorHeading('Luna');
    fireEvent.click(screen.getByRole('button', { name: 'Quitar Sentado' }));
  };

  it('un enlace del menú pide confirmación y «Seguir editando» conserva el borrador', async () => {
    await startEditing();
    fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
    const panel = await screen.findByRole('alertdialog', { name: 'Hay cambios sin guardar' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Seguir editando' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByText('0 / 30 ejercicios')).toBeTruthy();
  });

  it('«Salir sin guardar» continúa hacia el destino sin guardar nada', async () => {
    await startEditing();
    fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    expect(await screen.findByRole('heading', { name: 'Mis mascotas' })).toBeTruthy();
    expect(plans.replacePlan).not.toHaveBeenCalled();
  });

  it('cerrar la sesión con cambios pregunta antes de tocar la sesión', async () => {
    await startEditing();
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Hay cambios sin guardar' }),
    ).toBeTruthy();
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('sin cambios la navegación no pregunta', async () => {
    renderApp(PLAN_PATH);
    await editorHeading('Luna');
    fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
    expect(await screen.findByRole('heading', { name: 'Mis mascotas' })).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('el aviso no afecta a otras pantallas: cerrar sesión en la ficha no pregunta', async () => {
    auth.logout.mockResolvedValue('done');
    renderApp(DETAIL);
    await screen.findByRole('heading', { name: 'Luna' });
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(await screen.findByRole('heading', { name: 'Iniciar sesión' })).toBeTruthy();
    expect(auth.logout).toHaveBeenCalledWith(SESSION.csrfToken);
  });
});
