// @vitest-environment jsdom
import {
  TRAINING_SHIFTS,
  type Exercise,
  type TrainingDay,
  type TrainingDayShift,
} from '@dog-training/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import * as dayService from '../services/day';
import * as petsService from '../services/pets';
import * as trainingLogsService from '../services/trainingLogs';
import { GLOBAL_EXERCISE, PET, SESSION, renderApp } from '../testing/helpers';

// «Entrenar» dentro de la aplicación real: rutas, protección de sesión, menú, ficha de mascota y
// protección de cambios sin guardar con el router de datos. El comportamiento interno de la pantalla se
// prueba en TrainingDayPage.test.tsx y el del selector en TrainingPetSelectPage.test.tsx.
// «Hoy»: miércoles 4 de noviembre de 2026, 12:00 en Madrid.

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/day');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const days = vi.mocked(dayService);
const trainingLogs = vi.mocked(trainingLogsService);

const TODAY = '2026-11-04';
const OTHER = { ...PET, id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22', name: 'Bruno', breed: null };
const ENTRENAR = `/app/entrenar/${PET.id}`;

const SENTADO: Exercise = GLOBAL_EXERCISE;
const dayOf = (date: string): TrainingDay => ({
  date,
  shifts: TRAINING_SHIFTS.map((shift): TrainingDayShift => ({
    shift,
    enabled: true,
    entries: [{ exercise: SENTADO, planned: true, suggestedLevelId: null, log: null }],
  })),
  legacyLogs: [],
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-04T11:00:00Z'));
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET, OTHER] });
  pets.getPet.mockResolvedValue({ kind: 'ok', data: PET });
  days.getDay.mockImplementation(async (_petId, date) => ({
    kind: 'ok',
    data: dayOf(date ?? TODAY),
  }));
  trainingLogs.listTrainingLogs.mockResolvedValue({
    kind: 'ok',
    data: { trainingLogs: [], nextCursor: null },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const dayLoaded = () => screen.findByRole('tablist', { name: 'Turnos de entrenamiento' });
const menu = () => screen.findByRole('navigation', { name: 'Navegación de la aplicación' });
const shownDate = () =>
  screen
    .getByRole('navigation', { name: 'Navegación por días' })
    .querySelector('time')
    ?.getAttribute('datetime');

describe('rutas de Entrenar', () => {
  it('/app/entrenar muestra la selección de mascota', async () => {
    renderApp('/app/entrenar');
    expect(await screen.findByRole('list', { name: 'Mascotas para entrenar' })).toBeTruthy();
    expect(days.getDay).not.toHaveBeenCalled();
  });

  it('/app/entrenar/:petId muestra el entrenamiento de hoy, sin redirigir', async () => {
    const { router } = renderApp(ENTRENAR);
    await dayLoaded();
    expect(days.getDay).toHaveBeenCalledWith(PET.id, TODAY);
    expect(router.state.location.pathname).toBe(ENTRENAR);
    expect(shownDate()).toBe(TODAY);
  });

  it('/app/entrenar/:petId/:fecha muestra esa fecha', async () => {
    const { router } = renderApp(`${ENTRENAR}/2026-11-01`);
    await dayLoaded();
    expect(days.getDay).toHaveBeenCalledWith(PET.id, '2026-11-01');
    expect(router.state.location.pathname).toBe(`${ENTRENAR}/2026-11-01`);
    expect(shownDate()).toBe('2026-11-01');
  });

  it.each([
    ['futura', '2026-11-05'],
    ['de hace más de 30 días', '2026-10-04'],
    ['inválida', '2026-02-30'],
  ])('una fecha %s redirige a hoy', async (_name, date) => {
    const { router } = renderApp(`${ENTRENAR}/${date}`);
    await dayLoaded();
    expect(router.state.location.pathname).toBe(`${ENTRENAR}/${TODAY}`);
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('se muestran dentro del marco de la zona privada', async () => {
    renderApp(ENTRENAR);
    await dayLoaded();
    expect(await menu()).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeTruthy();
  });

  it.each([['/app/entrenar'], [ENTRENAR], [`${ENTRENAR}/2026-11-01`]])(
    'sin sesión, %s redirige al inicio de sesión sin pedir datos privados',
    async (path) => {
      auth.fetchSession.mockResolvedValue({ kind: 'anonymous' });
      const { router } = renderApp(path);
      expect(await screen.findByRole('heading', { name: 'Iniciar sesión' })).toBeTruthy();
      expect(router.state.location.pathname).toBe('/login');
      expect(pets.listPets).not.toHaveBeenCalled();
      expect(days.getDay).not.toHaveBeenCalled();
    },
  );

  it('una ruta de Entrenar inexistente vuelve al inicio de la zona privada', async () => {
    const { router } = renderApp(`${ENTRENAR}/2026-11-01/otra/mas`);
    expect(await screen.findByRole('heading', { name: 'Resumen de entrenamiento' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/app');
    expect(days.getDay).not.toHaveBeenCalled();
  });

  it('cambiar de fecha en la pantalla no vuelve a pedir las mascotas', async () => {
    renderApp(ENTRENAR);
    await dayLoaded();
    fireEvent.click(screen.getByRole('button', { name: /^Día anterior/ }));
    await vi.waitFor(() => expect(shownDate()).toBe('2026-11-03'));
    await dayLoaded();
    // El marco (mascota activa) y la pantalla la piden al abrir; cambiar de fecha no la vuelve a pedir.
    expect(pets.listPets).toHaveBeenCalledTimes(2);
  });
});

describe('menú principal', () => {
  it('tiene la opción «Entrenar», entre Mis mascotas y Ejercicios', async () => {
    renderApp('/app');
    const nav = await menu();
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Inicio',
      'Mis mascotas',
      'Entrenar',
      'Ejercicios',
      'Historial',
      'Estadísticas',
    ]);
    // «Entrenar» lleva directamente a la mascota activa (la primera, mientras no se elija otra).
    await vi.waitFor(() =>
      expect(within(nav).getByRole('link', { name: 'Entrenar' }).getAttribute('href')).toBe(
        ENTRENAR,
      ),
    );
    // El icono es decorativo.
    expect(
      within(nav).getByRole('link', { name: 'Entrenar' }).querySelector('svg[aria-hidden="true"]'),
    ).not.toBeNull();
  });

  it('no está activa fuera de Entrenar', async () => {
    renderApp('/app/mascotas');
    const nav = await menu();
    expect(
      within(nav).getByRole('link', { name: 'Entrenar' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it.each([['/app/entrenar'], [ENTRENAR], [`${ENTRENAR}/2026-11-01`]])(
    'está activa en %s y solo ella',
    async (path) => {
      renderApp(path);
      const nav = await menu();
      expect(within(nav).getByRole('link', { name: 'Entrenar' }).getAttribute('aria-current')).toBe(
        'page',
      );
      for (const other of ['Inicio', 'Mis mascotas', 'Ejercicios', 'Historial']) {
        expect(
          within(nav).getByRole('link', { name: other }).getAttribute('aria-current'),
        ).toBeNull();
      }
    },
  );

  it('desde el menú se llega al entrenamiento de la mascota activa', async () => {
    const { router } = renderApp('/app');
    const nav = await menu();
    await vi.waitFor(() =>
      expect(within(nav).getByRole('link', { name: 'Entrenar' }).getAttribute('href')).toBe(
        ENTRENAR,
      ),
    );
    fireEvent.click(within(nav).getByRole('link', { name: 'Entrenar' }));
    await dayLoaded();
    expect(router.state.location.pathname).toBe(ENTRENAR);
  });

  it('sin mascotas, «Entrenar» lleva a la pantalla donde se elige', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
    const { router } = renderApp('/app');
    fireEvent.click(within(await menu()).getByRole('link', { name: 'Entrenar' }));
    await screen.findByText('Aún no tienes mascotas');
    expect(router.state.location.pathname).toBe('/app/entrenar');
  });
});

describe('acceso desde la ficha de mascota', () => {
  it('«Entrenar» enlaza con el entrenamiento de esa mascota', async () => {
    renderApp(`/app/mascotas/${PET.id}`);
    await screen.findByRole('heading', { name: 'Luna' });
    const link = within(screen.getByRole('main')).getByRole('link', { name: 'Entrenar' });
    expect(link.getAttribute('href')).toBe(ENTRENAR);
  });

  it('conserva el resto de acciones de la ficha', async () => {
    renderApp(`/app/mascotas/${PET.id}`);
    await screen.findByRole('heading', { name: 'Luna' });
    expect(screen.getByRole('link', { name: 'Editar plan' }).getAttribute('href')).toBe(
      `/app/mascotas/${PET.id}/plan`,
    );
    expect(screen.getByRole('link', { name: 'Editar' }).getAttribute('href')).toBe(
      `/app/mascotas/${PET.id}/editar`,
    );
    expect(screen.getByRole('link', { name: 'Registrar sesión' })).toBeTruthy();
  });

  it('pulsarlo abre el entrenamiento de hoy de esa mascota', async () => {
    const { router } = renderApp(`/app/mascotas/${PET.id}`);
    await screen.findByRole('heading', { name: 'Luna' });
    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Entrenar' }));
    await dayLoaded();
    expect(router.state.location.pathname).toBe(ENTRENAR);
    expect(days.getDay).toHaveBeenCalledWith(PET.id, TODAY);
  });
});

describe('protección de cambios sin guardar y navegación del navegador', () => {
  const scoreFirstCard = () => {
    const panel = screen.getByRole('tabpanel');
    const card = within(panel).getByRole('article', { name: 'Sentado' });
    fireEvent.change(within(card).getByRole('combobox', { name: /Nivel/ }), {
      target: { value: SENTADO.levels[0]!.id },
    });
    fireEvent.click(within(card).getByRole('radio', { name: /^3 —/ }));
  };
  const leaveDialog = () => screen.findByRole('alertdialog');

  it('un enlace del menú con borradores pide confirmación; «Seguir entrenando» los conserva', async () => {
    renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.click(within(await menu()).getByRole('link', { name: 'Mis mascotas' }));
    const box = await leaveDialog();
    expect(within(box).getByText(/Si sales de Entrenar ahora/)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Seguir entrenando' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(within(screen.getByRole('tabpanel')).getByText('Cambios sin guardar')).toBeTruthy();
  });

  it('«Salir sin guardar» abandona Entrenar sin guardar nada', async () => {
    renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.click(within(await menu()).getByRole('link', { name: 'Mis mascotas' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    expect(await screen.findByRole('heading', { name: 'Mis mascotas' })).toBeTruthy();
    expect(days.scoreExercise).not.toHaveBeenCalled();
  });

  it('cerrar la sesión con borradores pregunta antes de tocar la sesión', async () => {
    renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(await leaveDialog()).toBeTruthy();
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('el enlace «Entrenar» del menú desde la propia pantalla no cambia de ruta: no pregunta ni pierde los borradores', async () => {
    const { router } = renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    const nav = await menu();
    await vi.waitFor(() =>
      expect(within(nav).getByRole('link', { name: 'Entrenar' }).getAttribute('href')).toBe(
        ENTRENAR,
      ),
    );
    fireEvent.click(within(nav).getByRole('link', { name: 'Entrenar' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(router.state.location.pathname).toBe(ENTRENAR);
  });

  it('otro enlace del menú desde la pantalla con borradores sí pregunta', async () => {
    renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.click(within(await menu()).getByRole('link', { name: 'Historial' }));
    expect(await leaveDialog()).toBeTruthy();
  });

  it('atrás y adelante funcionan sin borradores', async () => {
    const { router } = renderApp('/app/mascotas');
    await screen.findByRole('heading', { name: 'Mis mascotas' });
    await act(async () => {
      await router.navigate(ENTRENAR);
    });
    await dayLoaded();
    await act(async () => {
      await router.navigate(-1);
    });
    expect(await screen.findByRole('heading', { name: 'Mis mascotas' })).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await act(async () => {
      await router.navigate(1);
    });
    await dayLoaded();
    expect(router.state.location.pathname).toBe(ENTRENAR);
  });

  it('«Atrás» con borradores pide confirmación; cancelar se queda y confirmar vuelve', async () => {
    const { router } = renderApp('/app/mascotas');
    await screen.findByRole('heading', { name: 'Mis mascotas' });
    await act(async () => {
      await router.navigate(ENTRENAR);
    });
    await dayLoaded();
    scoreFirstCard();

    await act(async () => {
      void router.navigate(-1);
    });
    const box = await leaveDialog();
    fireEvent.click(within(box).getByRole('button', { name: 'Seguir entrenando' }));
    expect(router.state.location.pathname).toBe(ENTRENAR);
    expect(within(screen.getByRole('tabpanel')).getByText('Cambios sin guardar')).toBeTruthy();

    await act(async () => {
      void router.navigate(-1);
    });
    fireEvent.click(within(await leaveDialog()).getByRole('button', { name: 'Salir sin guardar' }));
    expect(await screen.findByRole('heading', { name: 'Mis mascotas' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/app/mascotas');
  });

  it('«Atrás» entre dos días de Entrenar con borradores usa el aviso de cambio de día', async () => {
    const { router } = renderApp(ENTRENAR);
    await dayLoaded();
    fireEvent.click(screen.getByRole('button', { name: /^Día anterior/ }));
    await vi.waitFor(() => expect(shownDate()).toBe('2026-11-03'));
    await dayLoaded();
    scoreFirstCard();
    await act(async () => {
      void router.navigate(-1);
    });
    const box = await leaveDialog();
    expect(within(box).getByText(/Si cambias de día ahora/)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Cambiar de día sin guardar' }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(ENTRENAR));
  });

  it('elegir otra mascota desde la propia pantalla con borradores pregunta', async () => {
    renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.change(screen.getByRole('combobox', { name: 'Mascota' }), {
      target: { value: OTHER.id },
    });
    const box = await leaveDialog();
    expect(within(box).getByText(/Si cambias de mascota ahora/)).toBeTruthy();
  });

  it('la protección de otras pantallas no cambia: sin borradores en Entrenar no hay aviso', async () => {
    renderApp(ENTRENAR);
    await dayLoaded();
    fireEvent.click(within(await menu()).getByRole('link', { name: 'Ejercicios' }));
    await vi.waitFor(() => expect(screen.queryByRole('tablist')).toBeNull());
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
