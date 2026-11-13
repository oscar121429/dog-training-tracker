// @vitest-environment jsdom
import {
  MAX_PLAN_EXERCISES,
  TRAINING_SHIFTS,
  type Exercise,
  type TrainingPlan,
} from '@dog-training/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router-dom';

type DataRouter = ReturnType<typeof createMemoryRouter>;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext';
import { AppShell } from '../components/AppShell';
import * as authService from '../services/auth';
import * as exercisesService from '../services/exercises';
import * as petsService from '../services/pets';
import * as planService from '../services/plan';
import { PET, SESSION, deferred, renderRoutes } from '../testing/helpers';
import { PlanEditorPage } from './PlanEditorPage';

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/exercises');
vi.mock('../services/plan');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const exercises = vi.mocked(exercisesService);
const plans = vi.mocked(planService);

const PATH = `/app/mascotas/${PET.id}/plan`;

const exercise = (n: number, name: string): Exercise => ({
  id: `7a1f3b0e-2c0a-4a43-8d57-${String(n).padStart(12, '0')}`,
  scope: 'global',
  name,
  category: 'obediencia',
  description: null,
  levels: [
    {
      id: `8a1f3b0e-0000-4a43-8d57-${String(n).padStart(12, '0')}`,
      difficulty: 'facil',
      instructions: 'i',
      successCriteria: 'c',
    },
  ],
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
});

const SENTADO = exercise(1, 'Sentado');
const QUIETO = exercise(2, 'Quieto');
const JUNTO = exercise(3, 'Junto');
const CATALOG = [SENTADO, QUIETO, JUNTO];

const planOf = (list: Exercise[], disabled: readonly string[] = []): TrainingPlan => ({
  shifts: TRAINING_SHIFTS.map((shift) => ({ shift, enabled: !disabled.includes(shift) })),
  items: list.map((item, position) => ({
    id: `9a1f3b0e-2c0a-4a43-8d57-${String(position + 1).padStart(12, '0')}`,
    position,
    exercise: item,
  })),
});

const ok = <T,>(data: T) => ({ kind: 'ok', data }) as const;

// Mismo marco que la aplicación (AppShell: menú y cierre de sesión) sobre un router de datos en memoria.
const routes: RouteObject[] = [
  {
    element: (
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    ),
    children: [
      { path: '/app/mascotas/:petId/plan', element: <PlanEditorPage /> },
      { path: '/app/mascotas/:petId', element: <p>Ficha de la mascota</p> },
      { path: '/app/mascotas', element: <p>Lista de mascotas</p> },
    ],
  },
  { path: '/login', element: <p>Pantalla de acceso</p> },
];

const renderPage = (path = PATH) => renderRoutes(routes, path);

const loaded = async () => {
  await screen.findByRole('heading', { level: 1, name: /Plan de entrenamiento de/ });
};
const renderLoaded = async () => {
  const { router } = renderPage();
  await loaded();
  return router;
};

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const save = () => button('Guardar cambios');
const planNames = () =>
  within(screen.getByRole('list', { name: 'Ejercicios del plan' }))
    .getAllByRole('listitem')
    .map((row) => within(row).getAllByText(/./, { selector: 'p' })[0]?.textContent);
const shiftStates = () =>
  screen.getAllByRole('switch').map((el) => el.getAttribute('aria-checked'));

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.getPet.mockResolvedValue(ok(PET));
  exercises.listExercises.mockResolvedValue(ok(CATALOG));
  plans.getPlan.mockResolvedValue(ok(planOf([SENTADO, QUIETO], ['tarde'])));
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('PlanEditorPage: carga', () => {
  it('muestra el título, el contador, los turnos y los ejercicios del plan', async () => {
    await renderLoaded();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Plan de entrenamiento de Luna' }),
    ).toBeTruthy();
    expect(screen.getByText('2 / 30 ejercicios')).toBeTruthy();
    expect(shiftStates()).toEqual(['true', 'true', 'false', 'true']);
    expect(planNames()).toEqual(['Sentado', 'Quieto']);
    // Solo se ofrece lo que no está en el plan.
    expect(screen.getByRole('button', { name: 'Añadir Junto' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Añadir Sentado' })).toBeNull();
    expect(plans.getPlan).toHaveBeenCalledWith(PET.id);
    expect(pets.getPet).toHaveBeenCalledWith(PET.id);
  });

  it('enlaza con la ficha de la mascota', async () => {
    await renderLoaded();
    expect(screen.getByRole('link', { name: '← Volver a la ficha' }).getAttribute('href')).toBe(
      `/app/mascotas/${PET.id}`,
    );
  });

  it('mientras carga muestra un estado de carga', async () => {
    const pending = deferred<Awaited<ReturnType<typeof planService.getPlan>>>();
    plans.getPlan.mockReturnValue(pending.promise);
    renderPage();
    expect(await screen.findByText('Cargando el plan…')).toBeTruthy();
    pending.resolve(ok(planOf([])));
    await loaded();
    expect(screen.queryByText('Cargando el plan…')).toBeNull();
  });

  it('una mascota inexistente muestra «Mascota no encontrada»', async () => {
    pets.getPet.mockResolvedValue({ kind: 'not_found' });
    plans.getPlan.mockResolvedValue({ kind: 'not_found' });
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Mascota no encontrada' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
  });

  it('un error de carga permite reintentar', async () => {
    exercises.listExercises.mockResolvedValueOnce({ kind: 'error' });
    renderPage();
    expect(
      await screen.findByText('No hemos podido cargar el plan. Inténtalo de nuevo.'),
    ).toBeTruthy();
    fireEvent.click(button('Reintentar'));
    await loaded();
    expect(planNames()).toEqual(['Sentado', 'Quieto']);
    expect(exercises.listExercises).toHaveBeenCalledTimes(2);
  });

  it('un plan vacío muestra el estado vacío y no hay nada que guardar', async () => {
    plans.getPlan.mockResolvedValue(ok(planOf([])));
    await renderLoaded();
    expect(screen.getByText('Todavía no hay ejercicios en el plan')).toBeTruthy();
    expect(screen.getByText('0 / 30 ejercicios')).toBeTruthy();
    expect(save().disabled).toBe(true);
    expect(button('Descartar cambios').disabled).toBe(true);
  });

  it('un catálogo sin ejercicios lo indica', async () => {
    exercises.listExercises.mockResolvedValue(ok([]));
    plans.getPlan.mockResolvedValue(ok(planOf([])));
    await renderLoaded();
    expect(screen.getByText('No hay ejercicios en el catálogo')).toBeTruthy();
  });
});

describe('PlanEditorPage: edición del borrador', () => {
  it('sin cambios, «Guardar» y «Descartar» están desactivados', async () => {
    await renderLoaded();
    expect(save().disabled).toBe(true);
    expect(button('Descartar cambios').disabled).toBe(true);
    expect(screen.queryByText('Hay cambios sin guardar')).toBeNull();
  });

  it('añadir un ejercicio lo pone al final y actualiza el contador', async () => {
    await renderLoaded();
    fireEvent.click(button('Añadir Junto'));
    expect(planNames()).toEqual(['Sentado', 'Quieto', 'Junto']);
    expect(screen.getByText('3 / 30 ejercicios')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Añadir Junto' })).toBeNull();
    expect(save().disabled).toBe(false);
    expect(screen.getByText('Hay cambios sin guardar')).toBeTruthy();
    expect(plans.replacePlan).not.toHaveBeenCalled();
  });

  it('quitar un ejercicio lo devuelve a los disponibles', async () => {
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    expect(planNames()).toEqual(['Quieto']);
    expect(screen.getByText('1 / 30 ejercicios')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Añadir Sentado' })).toBeTruthy();
    expect(save().disabled).toBe(false);
  });

  it('se puede vaciar el plan y guardarlo sin confirmación', async () => {
    plans.replacePlan.mockResolvedValue(ok(planOf([], ['tarde'])));
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(button('Quitar Quieto'));
    expect(screen.getByText('0 / 30 ejercicios')).toBeTruthy();
    fireEvent.click(save());
    await screen.findByText('Plan guardado');
    expect(plans.replacePlan.mock.calls[0]?.[2].exerciseIds).toEqual([]);
  });

  it('subir y bajar reordenan; volver al orden original deja de ser un cambio', async () => {
    await renderLoaded();
    fireEvent.click(button('Subir Quieto'));
    expect(planNames()).toEqual(['Quieto', 'Sentado']);
    expect(save().disabled).toBe(false);
    fireEvent.click(button('Bajar Quieto'));
    expect(planNames()).toEqual(['Sentado', 'Quieto']);
    expect(save().disabled).toBe(true);
  });

  it('activar y desactivar turnos solo cambia ese turno y no toca los ejercicios', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('switch', { name: 'Mañana' }));
    expect(shiftStates()).toEqual(['true', 'false', 'false', 'true']);
    fireEvent.click(screen.getByRole('switch', { name: 'Tarde' }));
    expect(shiftStates()).toEqual(['true', 'false', 'true', 'true']);
    expect(planNames()).toEqual(['Sentado', 'Quieto']);
    expect(save().disabled).toBe(false);
  });

  it('con 30 ejercicios muestra «30 / 30», avisa del límite y desactiva «Añadir»', async () => {
    const many = Array.from({ length: MAX_PLAN_EXERCISES + 1 }, (_, i) =>
      exercise(i + 1, `Ej ${i + 1}`),
    );
    exercises.listExercises.mockResolvedValue(ok(many));
    plans.getPlan.mockResolvedValue(ok(planOf(many.slice(0, MAX_PLAN_EXERCISES - 1))));
    await renderLoaded();
    expect(screen.getByText('29 / 30 ejercicios')).toBeTruthy();
    expect(screen.queryByText(/Has alcanzado el límite/)).toBeNull();

    fireEvent.click(button('Añadir Ej 30'));
    expect(screen.getByText('30 / 30 ejercicios')).toBeTruthy();
    expect(screen.getByText(/Has alcanzado el límite de 30 ejercicios/)).toBeTruthy();
    expect(button('Añadir Ej 31').disabled).toBe(true);

    // Al quitar uno se puede volver a añadir.
    fireEvent.click(button('Quitar Ej 1'));
    expect(button('Añadir Ej 31').disabled).toBe(false);
  });

  it('«Descartar cambios» restaura el último plan guardado sin llamar a la API', async () => {
    await renderLoaded();
    fireEvent.click(button('Añadir Junto'));
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(screen.getByRole('switch', { name: 'Casa' }));
    fireEvent.click(button('Descartar cambios'));
    expect(planNames()).toEqual(['Sentado', 'Quieto']);
    expect(shiftStates()).toEqual(['true', 'true', 'false', 'true']);
    expect(save().disabled).toBe(true);
    expect(plans.replacePlan).not.toHaveBeenCalled();
    expect(plans.getPlan).toHaveBeenCalledTimes(1);
  });
});

describe('PlanEditorPage: guardado', () => {
  it('envía un único PUT con el contrato, el CSRF y la mascota', async () => {
    plans.replacePlan.mockResolvedValue(ok(planOf([SENTADO, QUIETO, JUNTO], ['tarde', 'noche'])));
    await renderLoaded();
    fireEvent.click(button('Añadir Junto'));
    fireEvent.click(screen.getByRole('switch', { name: 'Noche' }));
    fireEvent.click(save());
    await screen.findByText('Plan guardado');

    expect(plans.replacePlan).toHaveBeenCalledTimes(1);
    expect(plans.replacePlan).toHaveBeenCalledWith(SESSION.csrfToken, PET.id, {
      exerciseIds: [SENTADO.id, QUIETO.id, JUNTO.id],
      shifts: [
        { shift: 'casa', enabled: true },
        { shift: 'manana', enabled: true },
        { shift: 'tarde', enabled: false },
        { shift: 'noche', enabled: false },
      ],
    });
  });

  it('reconstruye el borrador con la respuesta del servidor y ya no hay cambios', async () => {
    // El servidor devuelve otro orden y otro estado de turnos que los enviados.
    plans.replacePlan.mockResolvedValue(ok(planOf([JUNTO, SENTADO], ['casa'])));
    await renderLoaded();
    fireEvent.click(button('Añadir Junto'));
    fireEvent.click(save());
    await screen.findByText('Plan guardado');

    expect(planNames()).toEqual(['Junto', 'Sentado']);
    expect(screen.getByText('2 / 30 ejercicios')).toBeTruthy();
    expect(shiftStates()).toEqual(['false', 'true', 'true', 'true']);
    expect(save().disabled).toBe(true);
    expect(button('Descartar cambios').disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Añadir Quieto' })).toBeTruthy();
  });

  it('«Descartar» tras guardar vuelve al plan recién guardado, no al original', async () => {
    plans.replacePlan.mockResolvedValue(ok(planOf([SENTADO, QUIETO, JUNTO], ['tarde'])));
    await renderLoaded();
    fireEvent.click(button('Añadir Junto'));
    fireEvent.click(save());
    await screen.findByText('Plan guardado');
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(button('Descartar cambios'));
    expect(planNames()).toEqual(['Sentado', 'Quieto', 'Junto']);
  });

  it('la confirmación desaparece al volver a editar', async () => {
    plans.replacePlan.mockResolvedValue(ok(planOf([SENTADO, QUIETO, JUNTO], ['tarde'])));
    await renderLoaded();
    fireEvent.click(button('Añadir Junto'));
    fireEvent.click(save());
    await screen.findByText('Plan guardado');
    fireEvent.click(button('Quitar Junto'));
    expect(screen.queryByText('Plan guardado')).toBeNull();
  });

  it('durante el guardado bloquea las acciones y evita dobles envíos', async () => {
    const pending = deferred<Awaited<ReturnType<typeof planService.replacePlan>>>();
    plans.replacePlan.mockReturnValue(pending.promise);
    await renderLoaded();
    fireEvent.click(button('Añadir Junto'));
    const saveButton = save();
    fireEvent.click(saveButton);
    fireEvent.click(saveButton);

    expect(button('Guardando…')).toBe(saveButton);
    expect(saveButton.disabled).toBe(true);
    expect(button('Descartar cambios').disabled).toBe(true);
    expect(screen.getAllByRole('switch').every((el) => (el as HTMLButtonElement).disabled)).toBe(
      true,
    );
    for (const name of ['Subir Quieto', 'Bajar Sentado', 'Quitar Junto']) {
      expect(button(name).disabled).toBe(true);
    }
    expect(screen.queryByRole('button', { name: /^Añadir / })).toBeNull();
    expect(plans.replacePlan).toHaveBeenCalledTimes(1);

    pending.resolve(ok(planOf([SENTADO, QUIETO, JUNTO], ['tarde'])));
    await screen.findByText('Plan guardado');
    expect(button('Quitar Junto').disabled).toBe(false);
  });

  it('con el límite alcanzado, «Añadir» sigue bloqueado mientras se guarda', async () => {
    const pending = deferred<Awaited<ReturnType<typeof planService.replacePlan>>>();
    plans.replacePlan.mockReturnValue(pending.promise);
    await renderLoaded();
    fireEvent.click(button('Añadir Junto'));
    fireEvent.click(save());
    expect(
      (screen.getAllByRole('button') as HTMLButtonElement[]).filter((b) => b.disabled).length,
    ).toBeGreaterThan(5);
    pending.resolve({ kind: 'error' });
    await screen.findByRole('alert');
  });

  it('409 PLAN_LIMIT_REACHED: explica el límite de 30 y conserva el borrador', async () => {
    plans.replacePlan.mockResolvedValue({ kind: 'conflict_code', code: 'PLAN_LIMIT_REACHED' });
    await renderLoaded();
    fireEvent.click(button('Añadir Junto'));
    fireEvent.click(save());
    expect((await screen.findByRole('alert')).textContent).toContain('máximo 30 ejercicios');
    expect(planNames()).toEqual(['Sentado', 'Quieto', 'Junto']);
    expect(save().disabled).toBe(false);
  });

  it('404: avisa de que algo ya no está disponible y ofrece recargar', async () => {
    plans.replacePlan.mockResolvedValue({ kind: 'not_found' });
    await renderLoaded();
    fireEvent.click(button('Añadir Junto'));
    fireEvent.click(save());
    expect((await screen.findByRole('alert')).textContent).toContain('ya no está disponible');

    plans.getPlan.mockResolvedValue(ok(planOf([QUIETO])));
    fireEvent.click(button('Recargar datos'));
    await waitFor(() => expect(planNames()).toEqual(['Quieto']));
    expect(plans.getPlan).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(save().disabled).toBe(true);
  });

  it('400: muestra un mensaje de validación y conserva el borrador', async () => {
    plans.replacePlan.mockResolvedValue({ kind: 'validation', fieldErrors: { shifts: 'Mal' } });
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(save());
    expect((await screen.findByRole('alert')).textContent).toContain('no son válidos');
    expect(planNames()).toEqual(['Quieto']);
  });

  it('un error de red conserva el borrador y permite reintentar', async () => {
    plans.replacePlan.mockResolvedValueOnce({ kind: 'error' });
    await renderLoaded();
    fireEvent.click(button('Añadir Junto'));
    fireEvent.click(screen.getByRole('switch', { name: 'Casa' }));
    fireEvent.click(save());
    expect((await screen.findByRole('alert')).textContent).toContain('Tus cambios se conservan');
    expect(planNames()).toEqual(['Sentado', 'Quieto', 'Junto']);
    expect(shiftStates()).toEqual(['false', 'true', 'false', 'true']);
    expect(save().disabled).toBe(false);

    plans.replacePlan.mockResolvedValueOnce(
      ok(planOf([SENTADO, QUIETO, JUNTO], ['casa', 'tarde'])),
    );
    fireEvent.click(save());
    await screen.findByText('Plan guardado');
    expect(plans.replacePlan).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('401/403: vuelve a comprobar la sesión', async () => {
    plans.replacePlan.mockResolvedValue({ kind: 'unauthenticated' });
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(save());
    await waitFor(() => expect(auth.fetchSession).toHaveBeenCalledTimes(2));
  });
});

describe('PlanEditorPage: cambios sin guardar', () => {
  const beforeUnload = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event;
  };
  const dialog = () => screen.findByRole('alertdialog', { name: 'Hay cambios sin guardar' });
  const go = (router: DataRouter, to: string | number) =>
    act(async () => {
      await (typeof to === 'number' ? router.navigate(to) : router.navigate(to));
    });
  const here = (router: DataRouter) => router.state.location.pathname;
  // Parte de la lista de mascotas y entra en el editor, para tener una entrada anterior en el historial.
  const renderAfterList = async () => {
    const { router } = renderPage('/app/mascotas');
    await screen.findByText('Lista de mascotas');
    await go(router, PATH);
    await loaded();
    return router;
  };

  it('sin cambios no avisa al recargar ni al navegar', async () => {
    const router = await renderLoaded();
    expect(beforeUnload().defaultPrevented).toBe(false);
    fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
    expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(here(router)).toBe('/app/mascotas');
  });

  it('con cambios, recargar o cerrar la pestaña activa el aviso del navegador', async () => {
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    expect(beforeUnload().defaultPrevented).toBe(true);
    fireEvent.click(button('Descartar cambios'));
    expect(beforeUnload().defaultPrevented).toBe(false);
  });

  it('con cambios, un enlace interno muestra el aviso y «Seguir editando» conserva todo', async () => {
    const router = await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    const link = screen.getByRole('link', { name: 'Mis mascotas' });
    link.focus();
    fireEvent.click(link);

    const panel = await dialog();
    expect(within(panel).getByText(/perderás los cambios/)).toBeTruthy();
    expect(here(router)).toBe(PATH);
    expect(document.activeElement).toBe(
      within(panel).getByRole('button', { name: 'Seguir editando' }),
    );

    fireEvent.click(within(panel).getByRole('button', { name: 'Seguir editando' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(here(router)).toBe(PATH);
    expect(document.activeElement).toBe(link);
    expect(planNames()).toEqual(['Quieto']);
    expect(screen.queryByText('Lista de mascotas')).toBeNull();
  });

  it('«Salir sin guardar» continúa con la navegación detenida sin guardar nada', async () => {
    const router = await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
    expect(here(router)).toBe('/app/mascotas');
    expect(plans.replacePlan).not.toHaveBeenCalled();
  });

  it('el enlace «Volver a la ficha» también pide confirmación', async () => {
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(screen.getByRole('link', { name: '← Volver a la ficha' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    expect(await screen.findByText('Ficha de la mascota')).toBeTruthy();
  });

  it('Escape cierra el aviso y se sigue editando', async () => {
    const router = await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
    fireEvent.keyDown(await dialog(), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(here(router)).toBe(PATH);
    expect(planNames()).toEqual(['Quieto']);
  });

  it('Atrás con cambios muestra el aviso; «Seguir editando» se queda en la página', async () => {
    const router = await renderAfterList();
    fireEvent.click(button('Quitar Sentado'));
    await go(router, -1);
    const panel = await dialog();
    expect(here(router)).toBe(PATH);
    fireEvent.click(within(panel).getByRole('button', { name: 'Seguir editando' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(here(router)).toBe(PATH);
    expect(planNames()).toEqual(['Quieto']);
  });

  it('Atrás con cambios y «Salir sin guardar» vuelve a la página anterior', async () => {
    const router = await renderAfterList();
    fireEvent.click(button('Quitar Sentado'));
    await go(router, -1);
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
    expect(here(router)).toBe('/app/mascotas');
    expect(plans.replacePlan).not.toHaveBeenCalled();
  });

  it('Adelante con cambios también muestra el aviso', async () => {
    const router = await renderLoaded();
    // Se va a la ficha (sin cambios, sin aviso) y se vuelve atrás: queda una entrada «hacia delante».
    await go(router, `/app/mascotas/${PET.id}`);
    await screen.findByText('Ficha de la mascota');
    await go(router, -1);
    await loaded();
    fireEvent.click(button('Quitar Sentado'));
    await go(router, 1);
    const panel = await dialog();
    expect(here(router)).toBe(PATH);
    fireEvent.click(within(panel).getByRole('button', { name: 'Seguir editando' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(here(router)).toBe(PATH);
    expect(planNames()).toEqual(['Quieto']);
  });

  it('una navegación programática (navigate) con cambios muestra el aviso', async () => {
    const router = await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    await go(router, '/app/mascotas');
    const panel = await dialog();
    expect(here(router)).toBe(PATH);
    fireEvent.click(within(panel).getByRole('button', { name: 'Salir sin guardar' }));
    expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
  });

  it('sin cambios, la navegación programática no se detiene', async () => {
    const router = await renderLoaded();
    await go(router, '/app/mascotas');
    expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('solo se detiene si cambia la ruta o la consulta, no si se reemplaza la misma', async () => {
    const router = await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    await act(async () => {
      await router.navigate(PATH, { replace: true });
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await go(router, `${PATH}?x=1`);
    expect(await dialog()).toBeTruthy();
  });

  it('tras guardar ya no se avisa', async () => {
    plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(save());
    await screen.findByText('Plan guardado');
    expect(beforeUnload().defaultPrevented).toBe(false);
    fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
    expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('al salir de la página se retiran los avisos', async () => {
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    await screen.findByText('Lista de mascotas');
    expect(beforeUnload().defaultPrevented).toBe(false);
  });

  describe('el aviso abierto y los cambios que desaparecen', () => {
    const openByLink = async () => {
      const router = await renderLoaded();
      fireEvent.click(button('Quitar Sentado'));
      fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
      await dialog();
      return router;
    };
    const settle = () =>
      act(async () => {
        await Promise.resolve();
      });

    it('mientras está abierto, el aviso es modal y el resto de la aplicación queda inert', async () => {
      await openByLink();
      expect(screen.getByRole('alertdialog').getAttribute('aria-modal')).toBe('true');
      expect(document.querySelectorAll('[inert]').length).toBeGreaterThan(0);
      expect(screen.getByRole('alertdialog').closest('[inert]')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }));
      expect(document.querySelectorAll('[inert]')).toHaveLength(0);
    });

    it('guardar con el aviso abierto lo cierra, no navega y reinicia la protección', async () => {
      plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
      const router = await openByLink();
      fireEvent.click(save());
      await screen.findByText('Plan guardado');
      await settle();

      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(here(router)).toBe(PATH);
      expect(router.state.navigation.state).toBe('idle');
      expect(screen.queryByText('Lista de mascotas')).toBeNull();
      expect(planNames()).toEqual(['Quieto']);
      expect(document.querySelectorAll('[inert]')).toHaveLength(0);
      expect(beforeUnload().defaultPrevented).toBe(false);

      // Sin cambios, ahora sí se navega, sin aviso.
      fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
      expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('descartar con el aviso abierto lo cierra, no navega y reinicia la protección', async () => {
      const router = await openByLink();
      fireEvent.click(button('Descartar cambios'));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      await settle();

      expect(here(router)).toBe(PATH);
      expect(router.state.navigation.state).toBe('idle');
      expect(screen.queryByText('Lista de mascotas')).toBeNull();
      expect(planNames()).toEqual(['Sentado', 'Quieto']);
      expect(document.querySelectorAll('[inert]')).toHaveLength(0);
      expect(plans.replacePlan).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
      expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('si los cambios se deshacen a mano (vuelve al plan guardado), el aviso también se cierra', async () => {
      const router = await openByLink();
      // «Añadir» lo pone al final (Quieto, Sentado): con un solo «Subir» se recupera el plan guardado.
      fireEvent.click(button('Añadir Sentado'));
      expect(screen.getByRole('alertdialog')).toBeTruthy();
      fireEvent.click(button('Subir Sentado'));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(here(router)).toBe(PATH);
      expect(save().disabled).toBe(true);
    });

    it('con Atrás: descartar cierra el aviso y el historial queda intacto', async () => {
      const router = await renderAfterList();
      fireEvent.click(button('Quitar Sentado'));
      await go(router, -1);
      await dialog();
      fireEvent.click(button('Descartar cambios'));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      await settle();
      expect(here(router)).toBe(PATH);
      expect(router.state.navigation.state).toBe('idle');

      // Atrás funciona después, sin aviso.
      await go(router, -1);
      expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('con Atrás: guardar cierra el aviso y se permanece en la página', async () => {
      plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
      const router = await renderAfterList();
      fireEvent.click(button('Quitar Sentado'));
      await go(router, -1);
      await dialog();
      fireEvent.click(save());
      await screen.findByText('Plan guardado');
      await settle();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(here(router)).toBe(PATH);
      expect(screen.queryByText('Lista de mascotas')).toBeNull();
    });

    it('con la pregunta del cierre de sesión abierta, guardar la cancela sin cerrar la sesión', async () => {
      plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
      await renderLoaded();
      fireEvent.click(button('Quitar Sentado'));
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
      await dialog();
      fireEvent.click(save());
      await screen.findByText('Plan guardado');
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(auth.logout).not.toHaveBeenCalled();
      expect(document.querySelectorAll('[inert]')).toHaveLength(0);
    });
  });

  describe('cambiar de una mascota a otra con cambios sin guardar', () => {
    const OTHER_PET = { ...PET, id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22', name: 'Bruno' };
    const OTHER_PATH = `/app/mascotas/${OTHER_PET.id}/plan`;

    beforeEach(() => {
      pets.getPet.mockImplementation(async (id) => ok(id === OTHER_PET.id ? OTHER_PET : PET));
      plans.getPlan.mockImplementation(async (id) =>
        ok(id === OTHER_PET.id ? planOf([JUNTO]) : planOf([SENTADO, QUIETO], ['tarde'])),
      );
    });

    it('se detiene, y «Seguir editando» conserva el borrador de la primera mascota', async () => {
      const router = await renderLoaded();
      fireEvent.click(button('Quitar Sentado'));
      await go(router, OTHER_PATH);

      const panel = await dialog();
      expect(here(router)).toBe(PATH);
      expect(plans.getPlan).not.toHaveBeenCalledWith(OTHER_PET.id);
      fireEvent.click(within(panel).getByRole('button', { name: 'Seguir editando' }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(
        screen.getByRole('heading', { level: 1, name: 'Plan de entrenamiento de Luna' }),
      ).toBeTruthy();
      expect(planNames()).toEqual(['Quieto']);
    });

    it('«Salir sin guardar» abre el plan de la otra mascota, sin arrastrar el borrador', async () => {
      const router = await renderLoaded();
      fireEvent.click(button('Quitar Sentado'));
      await go(router, OTHER_PATH);
      fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));

      expect(
        await screen.findByRole('heading', { level: 1, name: 'Plan de entrenamiento de Bruno' }),
      ).toBeTruthy();
      expect(here(router)).toBe(OTHER_PATH);
      expect(plans.getPlan).toHaveBeenCalledWith(OTHER_PET.id);
      expect(planNames()).toEqual(['Junto']);
      expect(save().disabled).toBe(true);
      expect(plans.replacePlan).not.toHaveBeenCalled();
      expect(beforeUnload().defaultPrevented).toBe(false);
    });

    it('sin cambios, cambiar de mascota no pregunta', async () => {
      const router = await renderLoaded();
      await go(router, OTHER_PATH);
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Plan de entrenamiento de Bruno' }),
      ).toBeTruthy();
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
  });

  describe('sin avisos ni registros pendientes', () => {
    const signOutButton = () => screen.getByRole('button', { name: 'Cerrar sesión' });
    const clean = () => {
      expect(beforeUnload().defaultPrevented).toBe(false);
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(document.querySelectorAll('[inert]')).toHaveLength(0);
    };

    it('tras guardar: ni beforeunload, ni aviso, ni pregunta al cerrar sesión', async () => {
      plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
      auth.logout.mockResolvedValue('done');
      await renderLoaded();
      fireEvent.click(button('Quitar Sentado'));
      fireEvent.click(save());
      await screen.findByText('Plan guardado');
      clean();
      fireEvent.click(signOutButton());
      expect(await screen.findByText('Pantalla de acceso')).toBeTruthy();
      expect(auth.logout).toHaveBeenCalledTimes(1);
    });

    it('tras descartar: ni beforeunload, ni aviso, ni pregunta al cerrar sesión', async () => {
      auth.logout.mockResolvedValue('done');
      await renderLoaded();
      fireEvent.click(button('Quitar Sentado'));
      fireEvent.click(button('Descartar cambios'));
      clean();
      fireEvent.click(signOutButton());
      expect(await screen.findByText('Pantalla de acceso')).toBeTruthy();
      expect(auth.logout).toHaveBeenCalledTimes(1);
    });

    it('tras desmontar el editor: el registro desaparece y el cierre de sesión no pregunta', async () => {
      auth.logout.mockResolvedValue('done');
      await renderLoaded();
      fireEvent.click(button('Quitar Sentado'));
      fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
      await screen.findByText('Lista de mascotas');
      clean();
      // El marco (AppShell) sigue montado, pero ya no hay ninguna pantalla registrada.
      fireEvent.click(signOutButton());
      expect(await screen.findByText('Pantalla de acceso')).toBeTruthy();
      expect(auth.logout).toHaveBeenCalledTimes(1);
    });

    it('al desmontar con la pregunta del cierre de sesión abierta, no queda nada colgado', async () => {
      const router = await renderLoaded();
      fireEvent.click(button('Quitar Sentado'));
      fireEvent.click(signOutButton());
      await dialog();
      // Una navegación directa a una ruta sin guardián (el aviso se cierra al responder).
      fireEvent.click(screen.getByRole('button', { name: 'Salir sin guardar' }));
      await waitFor(() => expect(auth.logout).toHaveBeenCalledTimes(1));
      expect(router.state.navigation.state).not.toBe('loading');
    });
  });

  describe('bajo StrictMode', () => {
    const renderStrict = async () => {
      const router = createMemoryRouter(routes, { initialEntries: [PATH] });
      render(
        <StrictMode>
          <RouterProvider router={router} />
        </StrictMode>,
      );
      await loaded();
      return router;
    };

    it('carga, edita y avisa de la recarga solo con cambios', async () => {
      await renderStrict();
      expect(planNames()).toEqual(['Sentado', 'Quieto']);
      expect(beforeUnload().defaultPrevented).toBe(false);
      fireEvent.click(button('Quitar Sentado'));
      expect(beforeUnload().defaultPrevented).toBe(true);
      fireEvent.click(button('Descartar cambios'));
      expect(beforeUnload().defaultPrevented).toBe(false);
    });

    it('un enlace con cambios muestra un único aviso; «Seguir editando» y «Salir sin guardar» funcionan', async () => {
      const router = await renderStrict();
      fireEvent.click(button('Quitar Sentado'));
      fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
      expect(await screen.findAllByRole('alertdialog')).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(here(router)).toBe(PATH);

      fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
      expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
      expect(document.querySelectorAll('[inert]')).toHaveLength(0);
      expect(beforeUnload().defaultPrevented).toBe(false);
    });

    it('el cierre de sesión con cambios pregunta una vez y, sin cambios, no pregunta', async () => {
      auth.logout.mockResolvedValue('done');
      await renderStrict();
      fireEvent.click(button('Quitar Sentado'));
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
      expect(await screen.findAllByRole('alertdialog')).toHaveLength(1);
      expect(auth.logout).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }));
      fireEvent.click(button('Descartar cambios'));
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
      expect(await screen.findByText('Pantalla de acceso')).toBeTruthy();
      expect(auth.logout).toHaveBeenCalledTimes(1);
    });

    it('guardar con el aviso abierto también lo cierra', async () => {
      plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
      const router = await renderStrict();
      fireEvent.click(button('Quitar Sentado'));
      fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
      await dialog();
      fireEvent.click(save());
      await screen.findByText('Plan guardado');
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(here(router)).toBe(PATH);
    });
  });
});

describe('PlanEditorPage: cierre de sesión con cambios sin guardar', () => {
  const signOutButton = () => screen.getByRole('button', { name: 'Cerrar sesión' });

  it('sin cambios cierra la sesión directamente, sin aviso', async () => {
    auth.logout.mockResolvedValue('done');
    await renderLoaded();
    fireEvent.click(signOutButton());
    expect(await screen.findByText('Pantalla de acceso')).toBeTruthy();
    expect(auth.logout).toHaveBeenCalledWith(SESSION.csrfToken);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('con cambios pregunta antes y no toca la sesión hasta decidir', async () => {
    auth.logout.mockResolvedValue('done');
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    signOutButton().focus();
    fireEvent.click(signOutButton());

    const panel = await screen.findByRole('alertdialog', { name: 'Hay cambios sin guardar' });
    expect(auth.logout).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(
      within(panel).getByRole('button', { name: 'Seguir editando' }),
    );
  });

  it('«Seguir editando» no cierra la sesión, conserva el borrador y devuelve el foco al botón', async () => {
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    signOutButton().focus();
    fireEvent.click(signOutButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Seguir editando' }));

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(auth.logout).not.toHaveBeenCalled();
    expect(planNames()).toEqual(['Quieto']);
    expect(document.activeElement).toBe(signOutButton());
    expect(signOutButton().textContent).toContain('Cerrar sesión');
  });

  it('«Salir sin guardar» continúa con el cierre de sesión', async () => {
    auth.logout.mockResolvedValue('done');
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(signOutButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));

    expect(await screen.findByText('Pantalla de acceso')).toBeTruthy();
    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(auth.logout).toHaveBeenCalledWith(SESSION.csrfToken);
    expect(plans.replacePlan).not.toHaveBeenCalled();
  });

  it('si el servidor no confirma el cierre, la sesión y la página se conservan', async () => {
    auth.logout.mockResolvedValue('error');
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(signOutButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    expect(await screen.findByText(/No hemos podido cerrar la sesión/)).toBeTruthy();
    expect(planNames()).toEqual(['Quieto']);
  });

  it('Escape cancela el cierre de sesión', async () => {
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(signOutButton());
    fireEvent.keyDown(await screen.findByRole('alertdialog'), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('si mientras se pregunta se descartan los cambios, el cierre se cancela sin colgarse', async () => {
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(signOutButton());
    await screen.findByRole('alertdialog');
    fireEvent.click(button('Descartar cambios'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(auth.logout).not.toHaveBeenCalled();
    expect(signOutButton().textContent).toContain('Cerrar sesión');
    // Se puede volver a intentar y, sin cambios, ya no pregunta.
    auth.logout.mockResolvedValue('done');
    fireEvent.click(signOutButton());
    expect(await screen.findByText('Pantalla de acceso')).toBeTruthy();
  });

  it('tras guardar, cerrar la sesión ya no pregunta', async () => {
    plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
    auth.logout.mockResolvedValue('done');
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(save());
    await screen.findByText('Plan guardado');
    fireEvent.click(signOutButton());
    expect(await screen.findByText('Pantalla de acceso')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

// Protección de la salida JUSTO después de guardar (y tras un guardado fallido). Estas pruebas actúan en la
// microtarea posterior al commit que muestra el resultado, antes de que React ejecute los efectos pasivos de
// ese commit: es el instante exacto en el que fallaba, de forma intermitente, el cierre de sesión tras guardar
// (la protección aún creía que había cambios, preguntaba y esa pregunta se cancelaba sola). Si el estado de
// «cambios sin guardar» volviera a depender de un efecto posterior, fallarían siempre, no a veces.
describe('PlanEditorPage: protección de la salida justo tras guardar', () => {
  const signOutButton = () => screen.getByRole('button', { name: 'Cerrar sesión' });
  const beforeUnload = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event;
  };
  const dialog = () => screen.findByRole('alertdialog', { name: 'Hay cambios sin guardar' });

  // Ejecuta `action` en cuanto el commit que muestra `text` está en el DOM. Se registra ANTES que el
  // observador de `findBy…`, así que se ejecuta antes de que el test pueda reaccionar.
  const rightAfterCommitShowing = (text: string, action: () => void) => {
    const observer = new MutationObserver(() => {
      if (screen.queryByText(text) === null) return;
      observer.disconnect();
      action();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  };

  it('guardar y cerrar la sesión de inmediato: cierra sin preguntar', async () => {
    plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
    auth.logout.mockResolvedValue('done');
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    const stop = rightAfterCommitShowing('Plan guardado', () => signOutButton().click());
    fireEvent.click(save());
    await screen.findByText('Plan guardado');
    expect(await screen.findByText('Pantalla de acceso')).toBeTruthy();
    stop();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });

  it('guardar y navegar a otra pantalla de inmediato: navega sin avisar', async () => {
    plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
    const router = await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    const stop = rightAfterCommitShowing('Plan guardado', () =>
      screen.getByRole('link', { name: 'Mis mascotas' }).click(),
    );
    fireEvent.click(save());
    await screen.findByText('Plan guardado');
    expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
    stop();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(router.state.location.pathname).toBe('/app/mascotas');
  });

  it('guardar y recargar de inmediato: el navegador no avisa', async () => {
    plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    let prevented: boolean | null = null;
    const stop = rightAfterCommitShowing('Plan guardado', () => {
      prevented = beforeUnload().defaultPrevented;
    });
    fireEvent.click(save());
    await screen.findByText('Plan guardado');
    stop();
    expect(prevented).toBe(false);
  });

  it('con cambios pendientes sigue protegido: el cierre de sesión pregunta y no toca la sesión', async () => {
    auth.logout.mockResolvedValue('done');
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    expect(beforeUnload().defaultPrevented).toBe(true);
    fireEvent.click(signOutButton());
    await dialog();
    expect(auth.logout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }));
    fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
    await dialog();
  });

  it('un guardado fallido conserva la protección: el aviso del navegador, el enlace y el cierre de sesión siguen activos', async () => {
    plans.replacePlan.mockResolvedValue({ kind: 'error' });
    auth.logout.mockResolvedValue('done');
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(save());
    expect((await screen.findByRole('alert')).textContent).toContain('Tus cambios se conservan');
    expect(screen.getByText('Hay cambios sin guardar')).toBeTruthy();
    expect(beforeUnload().defaultPrevented).toBe(true);

    fireEvent.click(signOutButton());
    await dialog();
    expect(auth.logout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }));

    fireEvent.click(screen.getByRole('link', { name: 'Mis mascotas' }));
    await dialog();
    expect(screen.queryByText('Lista de mascotas')).toBeNull();
  });

  it('guardar y volver a editar: lo nuevo vuelve a estar protegido en el mismo instante', async () => {
    plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
    auth.logout.mockResolvedValue('done');
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(save());
    await screen.findByText('Plan guardado');
    expect(beforeUnload().defaultPrevented).toBe(false);

    fireEvent.click(button('Quitar Quieto'));
    expect(beforeUnload().defaultPrevented).toBe(true);
    fireEvent.click(signOutButton());
    await dialog();
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('guardado repetido sin cambios nuevos: no vuelve a enviar y sigue sin avisar', async () => {
    plans.replacePlan.mockResolvedValue(ok(planOf([QUIETO], ['tarde'])));
    auth.logout.mockResolvedValue('done');
    await renderLoaded();
    fireEvent.click(button('Quitar Sentado'));
    fireEvent.click(save());
    await screen.findByText('Plan guardado');
    expect(save().disabled).toBe(true);

    fireEvent.click(save());
    fireEvent.click(save());
    expect(plans.replacePlan).toHaveBeenCalledTimes(1);
    expect(beforeUnload().defaultPrevented).toBe(false);

    // Un segundo ciclo editar-guardar también deja la protección limpia, y se cierra sin preguntar.
    plans.replacePlan.mockResolvedValue(ok(planOf([], ['tarde'])));
    fireEvent.click(button('Quitar Quieto'));
    const stop = rightAfterCommitShowing('Plan guardado', () => signOutButton().click());
    fireEvent.click(save());
    await waitFor(() => expect(plans.replacePlan).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Pantalla de acceso')).toBeTruthy();
    stop();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });
});
