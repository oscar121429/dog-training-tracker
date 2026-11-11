// @vitest-environment jsdom
import {
  TRAINING_SHIFTS,
  type Exercise,
  type TrainingDay,
  type TrainingDayShift,
  type TrainingPlan,
} from '@dog-training/shared';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pathForPet, petRouteOf } from '../pets/ActivePet';
import * as authService from '../services/auth';
import * as dayService from '../services/day';
import * as exercisesService from '../services/exercises';
import * as petsService from '../services/pets';
import * as planService from '../services/plan';
import * as statsService from '../services/stats';
import * as logsService from '../services/trainingLogs';
import { GLOBAL_EXERCISE, PET, SESSION, mockViewport, renderApp } from '../testing/helpers';
import { formatToday, formatTodayShort } from './AppShell';

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/day');
vi.mock('../services/exercises');
vi.mock('../services/plan');
vi.mock('../services/stats');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const days = vi.mocked(dayService);
const exercises = vi.mocked(exercisesService);
const plans = vi.mocked(planService);
const stats = vi.mocked(statsService);
const logs = vi.mocked(logsService);

const TODAY = '2026-11-04';
const OTHER = { ...PET, id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22', name: 'Bruno', breed: null };
const ENTRENAR = `/app/entrenar/${PET.id}`;
const ENTRENAR_OTHER = `/app/entrenar/${OTHER.id}`;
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

const plan: TrainingPlan = {
  shifts: TRAINING_SHIFTS.map((shift) => ({ shift, enabled: true })),
  items: [{ id: '9a1f3b0e-2c0a-4a43-8d57-000000000001', position: 0, exercise: SENTADO }],
};

let restoreViewport: (() => void) | null = null;
const viewport = (desktop: boolean) => {
  restoreViewport = mockViewport(desktop);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-04T11:00:00Z'));
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET, OTHER] });
  pets.getPet.mockResolvedValue({ kind: 'ok', data: PET });
  exercises.listExercises.mockResolvedValue({ kind: 'ok', data: [SENTADO] });
  plans.getPlan.mockResolvedValue({ kind: 'ok', data: plan });
  days.getDay.mockImplementation(async (_petId, date) => ({
    kind: 'ok',
    data: dayOf(date ?? TODAY),
  }));
  stats.getPetStats.mockResolvedValue({
    kind: 'ok',
    data: { from: '2026-10-05', to: TODAY, series: [], weeks: [] },
  });
  logs.listTrainingLogs.mockResolvedValue({
    kind: 'ok',
    data: { trainingLogs: [], nextCursor: null },
  });
});

afterEach(() => {
  cleanup();
  restoreViewport?.();
  restoreViewport = null;
  vi.useRealTimers();
  vi.resetAllMocks();
});

const nav = () => screen.findByRole('navigation', { name: 'Navegación de la aplicación' });
const petSelect = () => screen.findByRole('combobox', { name: 'Mascota activa' });
const dayLoaded = () => screen.findByRole('tablist', { name: 'Turnos de entrenamiento' });
const leaveDialog = () => screen.findByRole('alertdialog');
const scoreFirstCard = () => {
  const card = within(screen.getByRole('tabpanel')).getByRole('article', { name: 'Sentado' });
  fireEvent.change(within(card).getByRole('combobox', { name: /Nivel/ }), {
    target: { value: SENTADO.levels[0]!.id },
  });
  fireEvent.click(within(card).getByRole('radio', { name: /^3 —/ }));
};

describe('rutas de mascota: petRouteOf y pathForPet', () => {
  it.each([
    [`/app/entrenar/${PET.id}`, PET.id],
    [`/app/entrenar/${PET.id}/2026-11-01`, PET.id],
    [`/app/mascotas/${PET.id}`, PET.id],
    [`/app/mascotas/${PET.id}/plan`, PET.id],
    [`/app/mascotas/${PET.id}/editar`, PET.id],
  ])('%s lleva la mascota', (path, petId) => {
    expect(petRouteOf(path)?.petId).toBe(petId);
  });

  it.each(['/app', '/app/entrenar', '/app/mascotas', '/app/mascotas/nueva', '/app/historial'])(
    '%s no lleva ninguna mascota',
    (path) => {
      expect(petRouteOf(path)).toBeNull();
      expect(pathForPet(path, OTHER.id)).toBeNull();
    },
  );

  it('la misma pantalla para otra mascota, conservando la fecha de «Entrenar»', () => {
    expect(pathForPet(`/app/entrenar/${PET.id}/2026-11-01`, OTHER.id)).toBe(
      `/app/entrenar/${OTHER.id}/2026-11-01`,
    );
    expect(pathForPet(`/app/mascotas/${PET.id}/plan`, OTHER.id)).toBe(
      `/app/mascotas/${OTHER.id}/plan`,
    );
    expect(pathForPet(`/app/mascotas/${PET.id}`, OTHER.id)).toBe(`/app/mascotas/${OTHER.id}`);
  });
});

describe('escritorio: barra lateral', () => {
  it('una sola navegación con los seis enlaces de siempre, sin barra inferior', async () => {
    renderApp('/app');
    const navigation = await nav();
    expect(screen.getAllByRole('navigation', { name: 'Navegación de la aplicación' })).toHaveLength(
      1,
    );
    expect(
      within(navigation)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Inicio', 'Mis mascotas', 'Entrenar', 'Ejercicios', 'Historial', 'Estadísticas']);
    expect(screen.queryByRole('button', { name: 'Más' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Abrir menú' })).toBeNull();
  });

  it('es la barra verde oscuro y lleva la marca con el icono de huella', async () => {
    renderApp('/app');
    const aside = (await nav()).closest('aside');
    expect(aside?.className).toContain('bg-brand-900');
    const brand = within(aside as HTMLElement).getByRole('link', { name: 'Evolución Canina' });
    expect(brand.getAttribute('href')).toBe('/app');
    expect(brand.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it.each([
    ['/app', 'Inicio'],
    ['/app/mascotas', 'Mis mascotas'],
    [`/app/mascotas/${PET.id}`, 'Mis mascotas'],
    ['/app/entrenar', 'Entrenar'],
    [ENTRENAR, 'Entrenar'],
    ['/app/ejercicios', 'Ejercicios'],
    ['/app/historial', 'Historial'],
    ['/app/estadisticas', 'Estadísticas'],
  ])('en %s solo «%s» está activo (aria-current y estilo)', async (path, active) => {
    renderApp(path);
    const navigation = await nav();
    for (const link of within(navigation).getAllByRole('link')) {
      const isActive = link.textContent === active;
      expect(link.getAttribute('aria-current')).toBe(isActive ? 'page' : null);
      // El estado activo no depende solo del color: peso, fondo y borde propios.
      expect(link.className.includes('font-semibold')).toBe(isActive);
      expect(link.className.includes('bg-brand-700')).toBe(isActive);
    }
  });

  it('abajo: la cuenta y el cierre de sesión; cerrar sesión lleva a /login', async () => {
    auth.logout.mockResolvedValue('done');
    const { router } = renderApp('/app');
    const aside = (await nav()).closest('aside') as HTMLElement;
    expect(within(aside).getByText(SESSION.user.email)).toBeTruthy();
    fireEvent.click(within(aside).getByRole('button', { name: 'Cerrar sesión' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });

  it('la cabecera ya no lleva saludo ni botón de perfil deshabilitado', async () => {
    renderApp('/app');
    await nav();
    expect(screen.queryByRole('button', { name: /Mi perfil/ })).toBeNull();
    expect(screen.queryByText(/^(Buenos días|Buenas tardes|Buenas noches)$/)).toBeNull();
  });
});

describe('cabecera: fecha', () => {
  it('lleva la fecha larga (escritorio) y la corta (móvil) en el mismo <time>', async () => {
    renderApp('/app');
    await nav();
    const now = new Date();
    expect(screen.getByText(formatToday(now))).toBeTruthy();
    const short = screen.getByText(formatTodayShort(now));
    expect(short.closest('time')).toBe(screen.getByText(formatToday(now)).closest('time'));
    // La corta cabe en pantallas estrechas: solo se ve por debajo de sm.
    expect(short.className).toContain('sm:hidden');
  });

  it('formatTodayShort: «mié, 4 nov», sin puntos', () => {
    expect(formatTodayShort(new Date('2026-11-04T12:00:00Z'))).toBe('mié, 4 nov');
  });
});

describe('selector de mascota activa (cabecera)', () => {
  it('con varias mascotas: un selector con sus nombres y la primera elegida', async () => {
    renderApp('/app');
    const select = (await petSelect()) as HTMLSelectElement;
    expect(select.value).toBe(PET.id);
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Luna', 'Bruno']);
    // El avatar de la mascota acompaña al selector.
    expect(
      screen.getByTestId('active-pet').querySelector('svg[aria-hidden="true"]'),
    ).not.toBeNull();
  });

  it('con una sola mascota: su nombre, sin selector', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET] });
    renderApp('/app');
    await nav();
    expect((await screen.findByTestId('active-pet')).textContent).toBe('Luna');
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('sin mascotas, o si falla la carga: no hay selector', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
    const { unmount } = renderApp('/app');
    await nav();
    await screen.findByText('Todavía no hay mascotas registradas.');
    expect(screen.queryByTestId('active-pet')).toBeNull();
    unmount();
    pets.listPets.mockResolvedValue({ kind: 'error' });
    renderApp('/app');
    await nav();
    await screen.findAllByText('No hemos podido cargar tus mascotas.');
    expect(screen.queryByTestId('active-pet')).toBeNull();
  });

  it('cambiar de mascota actualiza el Inicio al instante', async () => {
    renderApp('/app');
    fireEvent.change(await petSelect(), { target: { value: OTHER.id } });
    await screen.findByText(/Actividad y progreso de Bruno/);
    expect(stats.getPetStats.mock.calls.at(-1)?.[0]).toBe(OTHER.id);
  });

  it('la selección se conserva al navegar: Inicio → Estadísticas → Entrenar', async () => {
    const { router } = renderApp('/app');
    fireEvent.change(await petSelect(), { target: { value: OTHER.id } });
    await screen.findByText(/Actividad y progreso de Bruno/);

    fireEvent.click(within(await nav()).getByRole('link', { name: 'Estadísticas' }));
    await screen.findByRole('heading', { level: 1, name: 'Estadísticas' });
    expect(((await petSelect()) as HTMLSelectElement).value).toBe(OTHER.id);
    await waitFor(() => expect(stats.getPetStats.mock.calls.at(-1)?.[0]).toBe(OTHER.id));

    // «Entrenar» lleva directamente a la mascota activa.
    const train = within(await nav()).getByRole('link', { name: 'Entrenar' });
    expect(train.getAttribute('href')).toBe(ENTRENAR_OTHER);
    fireEvent.click(train);
    await dayLoaded();
    expect(router.state.location.pathname).toBe(ENTRENAR_OTHER);
    expect(days.getDay).toHaveBeenLastCalledWith(OTHER.id, TODAY);
    expect(((await petSelect()) as HTMLSelectElement).value).toBe(OTHER.id);
  });

  it('una ruta que lleva la mascota manda: al abrir Entrenar con otra, pasa a ser la activa en todas partes', async () => {
    renderApp(ENTRENAR_OTHER);
    await dayLoaded();
    expect(((await petSelect()) as HTMLSelectElement).value).toBe(OTHER.id);
    fireEvent.click(within(await nav()).getByRole('link', { name: 'Inicio' }));
    await screen.findByText(/Actividad y progreso de Bruno/);
    expect(((await petSelect()) as HTMLSelectElement).value).toBe(OTHER.id);
  });

  it('en «Entrenar», cambiar de mascota navega a la otra conservando la fecha', async () => {
    const { router } = renderApp(`${ENTRENAR}/2026-11-01`);
    await dayLoaded();
    fireEvent.change(await petSelect(), { target: { value: OTHER.id } });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`${ENTRENAR_OTHER}/2026-11-01`),
    );
    await dayLoaded();
    expect(days.getDay).toHaveBeenLastCalledWith(OTHER.id, '2026-11-01');
    expect(((await petSelect()) as HTMLSelectElement).value).toBe(OTHER.id);
  });

  it('en el editor del plan, cambiar de mascota abre el plan de la otra', async () => {
    const { router } = renderApp(`/app/mascotas/${PET.id}/plan`);
    await screen.findByRole('heading', { level: 1, name: /Plan de entrenamiento de/ });
    fireEvent.change(await petSelect(), { target: { value: OTHER.id } });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/app/mascotas/${OTHER.id}/plan`),
    );
  });

  it('la lista del marco se vuelve a pedir al entrar en /app/mascotas (por si se creó o eliminó una) y no en otras secciones', async () => {
    renderApp('/app');
    await nav();
    await petSelect();
    // Estadísticas lee la mascota activa del marco: no pide la lista por su cuenta.
    const before = pets.listPets.mock.calls.length;
    fireEvent.click(within(await nav()).getByRole('link', { name: 'Estadísticas' }));
    await screen.findByRole('heading', { level: 1, name: 'Estadísticas' });
    expect(pets.listPets).toHaveBeenCalledTimes(before);
    // Mis mascotas lee la lista del marco, que la refresca: UNA petición más (no dos).
    fireEvent.click(within(await nav()).getByRole('link', { name: 'Mis mascotas' }));
    await screen.findByRole('heading', { level: 1, name: 'Mis mascotas' });
    await waitFor(() => expect(pets.listPets.mock.calls.length).toBe(before + 1));
  });
});

describe('móvil: barra inferior', () => {
  beforeEach(() => viewport(false));

  it('una sola navegación: Inicio, Entrenar, Historial, Estadísticas y «Más»; sin barra lateral ni hamburguesa', async () => {
    renderApp('/app');
    const navigation = await nav();
    expect(screen.getAllByRole('navigation', { name: 'Navegación de la aplicación' })).toHaveLength(
      1,
    );
    expect(navigation.closest('aside')).toBeNull();
    expect(
      within(navigation)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['Inicio', 'Entrenar', 'Historial', 'Estadísticas']);
    expect(within(navigation).getByRole('button', { name: 'Más' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Abrir menú' })).toBeNull();
    // Sin enlaces duplicados: un único «Entrenar» en la navegación.
    expect(within(navigation).getAllByRole('link', { name: 'Entrenar' })).toHaveLength(1);
  });

  it('mantiene las rutas: los mismos destinos que en escritorio', async () => {
    renderApp('/app');
    const navigation = await nav();
    await petSelect();
    await waitFor(() =>
      expect(within(navigation).getByRole('link', { name: 'Entrenar' }).getAttribute('href')).toBe(
        ENTRENAR,
      ),
    );
    expect(within(navigation).getByRole('link', { name: 'Inicio' }).getAttribute('href')).toBe(
      '/app',
    );
    expect(within(navigation).getByRole('link', { name: 'Historial' }).getAttribute('href')).toBe(
      '/app/historial',
    );
    expect(
      within(navigation).getByRole('link', { name: 'Estadísticas' }).getAttribute('href'),
    ).toBe('/app/estadisticas');
  });

  it('es fija abajo, respeta el área segura de iOS y el contenido deja espacio debajo', async () => {
    renderApp('/app');
    const navigation = await nav();
    expect(navigation.className).toContain('fixed');
    expect(navigation.className).toContain('bottom-0');
    expect(navigation.className).toContain('pb-[env(safe-area-inset-bottom)]');
    expect(screen.getByRole('main').className).toContain('safe-area-inset-bottom');
  });

  it.each([
    ['/app', 'Inicio'],
    ['/app/entrenar', 'Entrenar'],
    [ENTRENAR, 'Entrenar'],
    ['/app/historial', 'Historial'],
    ['/app/estadisticas', 'Estadísticas'],
  ])('en %s el activo es «%s» (aria-current y estilo)', async (path, active) => {
    renderApp(path);
    const navigation = await nav();
    for (const link of within(navigation).getAllByRole('link')) {
      const isActive = link.textContent === active;
      expect(link.getAttribute('aria-current')).toBe(isActive ? 'page' : null);
      if (link.textContent !== 'Entrenar') {
        expect(link.className.includes('text-brand-800')).toBe(isActive);
        expect(link.className.includes('font-semibold')).toBe(isActive);
      }
    }
  });

  it('«Más» aparece activo en las pantallas que contiene (Mis mascotas y Ejercicios)', async () => {
    renderApp('/app/ejercicios');
    const more = within(await nav()).getByRole('button', { name: 'Más' });
    expect(more.className).toContain('text-brand-800');
    cleanup();
    renderApp('/app/historial');
    expect(within(await nav()).getByRole('button', { name: 'Más' }).className).not.toContain(
      'text-brand-800',
    );
  });

  it('«Entrenar» es la acción destacada (botón redondo de marca)', async () => {
    renderApp('/app');
    const train = within(await nav()).getByRole('link', { name: 'Entrenar' });
    expect(train.querySelector('span.rounded-full.bg-brand-800')).not.toBeNull();
  });

  it('la cabecera muestra la marca, la mascota activa y la fecha corta', async () => {
    renderApp('/app');
    await nav();
    const brand = screen.getByRole('link', { name: 'Evolución Canina, ir al inicio' });
    expect(brand.getAttribute('href')).toBe('/app');
    expect(((await petSelect()) as HTMLSelectElement).value).toBe(PET.id);
    expect(screen.getByText(formatTodayShort(new Date()))).toBeTruthy();
  });

  it('el selector de mascota también funciona en móvil', async () => {
    renderApp('/app');
    fireEvent.change(await petSelect(), { target: { value: OTHER.id } });
    await screen.findByText(/Actividad y progreso de Bruno/);
  });
});

describe('móvil: menú «Más»', () => {
  beforeEach(() => viewport(false));

  const openMore = async () => {
    const button = within(await nav()).getByRole('button', { name: 'Más' });
    fireEvent.click(button);
    return { button, dialog: await screen.findByRole('dialog', { name: 'Más' }) };
  };

  it('se abre como diálogo modal con Mis mascotas, Ejercicios, la cuenta y cerrar sesión', async () => {
    renderApp('/app');
    const button = within(await nav()).getByRole('button', { name: 'Más' });
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Más' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(within(dialog).getByRole('link', { name: 'Mis mascotas' }).getAttribute('href')).toBe(
      '/app/mascotas',
    );
    expect(within(dialog).getByRole('link', { name: 'Ejercicios' }).getAttribute('href')).toBe(
      '/app/ejercicios',
    );
    expect(within(dialog).getByText(SESSION.user.email)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Cerrar sesión' })).toBeTruthy();
  });

  it('al abrir, el foco pasa a la hoja', async () => {
    renderApp('/app');
    const { dialog } = await openMore();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('Escape la cierra y el foco vuelve al botón «Más»', async () => {
    renderApp('/app');
    const { button } = await openMore();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Más' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it.each(['Cerrar', 'Cerrar menú'])('«%s» la cierra y devuelve el foco', async (name) => {
    renderApp('/app');
    const { button } = await openMore();
    fireEvent.click(screen.getByRole('button', { name }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('Tab no sale de la hoja: da la vuelta del último al primer elemento y al revés', async () => {
    renderApp('/app');
    const { dialog } = await openMore();
    const items = Array.from(
      dialog.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'),
    );
    const first = items[0]!;
    const last = items[items.length - 1]!;
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    first.focus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('un enlace navega y cierra la hoja', async () => {
    const { router } = renderApp('/app');
    const { dialog } = await openMore();
    fireEvent.click(within(dialog).getByRole('link', { name: 'Ejercicios' }));
    await screen.findByRole('heading', { level: 1, name: 'Ejercicios' });
    expect(router.state.location.pathname).toBe('/app/ejercicios');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('en Mis mascotas, su entrada aparece como activa dentro de «Más»', async () => {
    renderApp('/app/mascotas');
    const { dialog } = await openMore();
    expect(
      within(dialog).getByRole('link', { name: 'Mis mascotas' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(
      within(dialog).getByRole('link', { name: 'Ejercicios' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('cerrar sesión desde «Más» cierra la hoja y lleva a /login', async () => {
    auth.logout.mockResolvedValue('done');
    const { router } = renderApp('/app');
    const { dialog } = await openMore();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cerrar sesión' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });
});

// La protección contra la pérdida de cambios no se toca: la navegación son enlaces del router y el cierre
// de sesión consulta antes el mismo registro, en escritorio y en móvil.
describe('protección de cambios sin guardar (escritorio)', () => {
  it('un enlace de la barra lateral pide confirmación; «Seguir entrenando» conserva todo', async () => {
    const { router } = renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.click(within(await nav()).getByRole('link', { name: 'Historial' }));
    const box = await leaveDialog();
    expect(router.state.location.pathname).toBe(ENTRENAR);
    fireEvent.click(within(box).getByRole('button', { name: /Seguir/ }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(router.state.location.pathname).toBe(ENTRENAR);
  });

  it('«Salir sin guardar» continúa a donde se iba', async () => {
    const { router } = renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.click(within(await nav()).getByRole('link', { name: 'Estadísticas' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    await screen.findByRole('heading', { level: 1, name: 'Estadísticas' });
    expect(router.state.location.pathname).toBe('/app/estadisticas');
  });

  it('el selector de mascota también pregunta; si se queda, no cambia ni la ruta ni la mascota', async () => {
    const { router } = renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.change(await petSelect(), { target: { value: OTHER.id } });
    const box = await leaveDialog();
    expect(router.state.location.pathname).toBe(ENTRENAR);
    fireEvent.click(within(box).getByRole('button', { name: /Seguir/ }));
    expect(router.state.location.pathname).toBe(ENTRENAR);
    expect(((await petSelect()) as HTMLSelectElement).value).toBe(PET.id);
    // El borrador sigue ahí.
    expect(
      within(
        within(screen.getByRole('tabpanel')).getByRole('article', { name: 'Sentado' }),
      ).getByRole('radio', { name: /^3 —/ }),
    ).toHaveProperty('checked', true);
  });

  it('el selector de mascota, si se decide salir, abre la otra mascota', async () => {
    const { router } = renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.change(await petSelect(), { target: { value: OTHER.id } });
    // El aviso lleva el texto propio del cambio de mascota.
    fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de mascota sin guardar' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(ENTRENAR_OTHER));
    expect(((await petSelect()) as HTMLSelectElement).value).toBe(OTHER.id);
  });

  it('cerrar sesión con borradores pregunta antes y no llama al servidor hasta decidir', async () => {
    auth.logout.mockResolvedValue('done');
    renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    const aside = (await nav()).closest('aside') as HTMLElement;
    fireEvent.click(within(aside).getByRole('button', { name: 'Cerrar sesión' }));
    await leaveDialog();
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('el editor del plan con cambios también pregunta al usar la barra lateral', async () => {
    const { router } = renderApp(`/app/mascotas/${PET.id}/plan`);
    await screen.findByRole('heading', { level: 1, name: /Plan de entrenamiento de/ });
    fireEvent.click(screen.getByRole('button', { name: 'Quitar Sentado' }));
    fireEvent.click(within(await nav()).getByRole('link', { name: 'Historial' }));
    await screen.findByRole('alertdialog', { name: 'Hay cambios sin guardar' });
    expect(router.state.location.pathname).toBe(`/app/mascotas/${PET.id}/plan`);
  });
});

describe('protección de cambios sin guardar (móvil)', () => {
  beforeEach(() => viewport(false));

  it('un enlace de la barra inferior pide confirmación', async () => {
    const { router } = renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.click(within(await nav()).getByRole('link', { name: 'Historial' }));
    await leaveDialog();
    expect(router.state.location.pathname).toBe(ENTRENAR);
  });

  it('un enlace del menú «Más» pide confirmación (la hoja se cierra y el aviso queda encima)', async () => {
    const { router } = renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.click(within(await nav()).getByRole('button', { name: 'Más' }));
    const sheet = await screen.findByRole('dialog', { name: 'Más' });
    fireEvent.click(within(sheet).getByRole('link', { name: 'Ejercicios' }));
    await leaveDialog();
    expect(screen.queryByRole('dialog', { name: 'Más' })).toBeNull();
    expect(router.state.location.pathname).toBe(ENTRENAR);
    // Salir continúa a donde se iba.
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/ejercicios'));
  });

  it('cerrar sesión desde «Más» con borradores pregunta antes de tocar la sesión', async () => {
    auth.logout.mockResolvedValue('done');
    renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.click(within(await nav()).getByRole('button', { name: 'Más' }));
    const sheet = await screen.findByRole('dialog', { name: 'Más' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cerrar sesión' }));
    await leaveDialog();
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('el selector de la cabecera también pregunta en móvil', async () => {
    const { router } = renderApp(ENTRENAR);
    await dayLoaded();
    scoreFirstCard();
    fireEvent.change(await petSelect(), { target: { value: OTHER.id } });
    await leaveDialog();
    expect(router.state.location.pathname).toBe(ENTRENAR);
  });
});
