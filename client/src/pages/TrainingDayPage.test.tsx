// @vitest-environment jsdom
import {
  TRAINING_SHIFTS,
  type Exercise,
  type LegacyTrainingLog,
  type ShiftTrainingLog,
  type TrainingDay,
  type TrainingDayEntry,
  type TrainingDayShift,
  type TrainingShift,
} from '@dog-training/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { Outlet } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext';
import * as authService from '../services/auth';
import * as dayService from '../services/day';
import * as petsService from '../services/pets';
import * as trainingLogsService from '../services/trainingLogs';
import { GLOBAL_EXERCISE, PET, SESSION, deferred, renderRoutes } from '../testing/helpers';
import { TrainingDayPage } from './TrainingDayPage';

// La pantalla «Entrenar» (solo carga y visualización) sobre un router de datos en memoria, con los
// servicios simulados. «Hoy» se fija con un reloj simulado: miércoles 4 de noviembre de 2026, 12:00 en
// Madrid (turno de tarde). Intervalo permitido: 5 de octubre – 4 de noviembre.

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/day');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const days = vi.mocked(dayService);
const trainingLogs = vi.mocked(trainingLogsService);

const NOW = new Date('2026-11-04T11:00:00Z');
const TODAY = '2026-11-04';
const OTHER = { ...PET, id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22', name: 'Bruno', breed: null };
const STAMP = '2026-11-04T10:00:00.000Z';

const SENTADO = GLOBAL_EXERCISE;
const QUIETO: Exercise = {
  ...GLOBAL_EXERCISE,
  id: '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b05',
  name: 'Quieto',
  levels: GLOBAL_EXERCISE.levels.map((level, i) => ({
    ...level,
    id: `8b1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b1${i}`,
  })),
};
const JUNTO: Exercise = {
  ...GLOBAL_EXERCISE,
  id: '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b06',
  name: 'Junto',
  levels: GLOBAL_EXERCISE.levels.map((level, i) => ({
    ...level,
    id: `8c1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b1${i}`,
  })),
};

const EXERCISES: Record<string, Exercise> = {
  [SENTADO.id]: SENTADO,
  [QUIETO.id]: QUIETO,
  [JUNTO.id]: JUNTO,
};

let counter = 0;
const logFor = (
  exercise: Exercise,
  shift: TrainingShift,
  overrides: Partial<ShiftTrainingLog> = {},
): ShiftTrainingLog => {
  counter += 1;
  return {
    id: `9c1f3b0e-2c0a-4a43-8d57-${String(counter).padStart(12, '0')}`,
    petId: PET.id,
    petName: PET.name,
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    levelId: exercise.levels[0]!.id,
    difficulty: 'facil',
    shift,
    trainedOn: TODAY,
    score: 3,
    notes: null,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  };
};

const entry = (
  exercise: Exercise,
  log: ShiftTrainingLog | null = null,
  planned = true,
): TrainingDayEntry => ({ exercise, planned, suggestedLevelId: null, log });

const shiftOf = (
  shift: TrainingShift,
  entries: TrainingDayEntry[],
  enabled = true,
): TrainingDayShift => ({ shift, enabled, entries });

const LEGACY: LegacyTrainingLog = {
  ...logFor(QUIETO, 'casa'),
  shift: null,
  notes: 'Sesión antigua',
  score: 1,
};

// casa: Sentado sin puntuar · mañana: Sentado puntuado + Junto retirado · tarde: Sentado y Quieto sin
// puntuar · noche (desactivada): Sentado puntuado.
const dayOf = (date: string, overrides: Partial<TrainingDay> = {}): TrainingDay => ({
  date,
  shifts: [
    shiftOf('casa', [entry(SENTADO)]),
    shiftOf('manana', [
      entry(SENTADO, logFor(SENTADO, 'manana', { score: 3, notes: 'Bien por la mañana' })),
      entry(JUNTO, logFor(JUNTO, 'manana', { score: 2 }), false),
    ]),
    shiftOf('tarde', [entry(SENTADO), entry(QUIETO)]),
    shiftOf('noche', [entry(SENTADO, logFor(SENTADO, 'noche', { score: 4 }))], false),
  ],
  legacyLogs: [LEGACY],
  ...overrides,
});

const ok = <T,>(data: T) => ({ kind: 'ok', data }) as const;

const routes = [
  {
    element: (
      <AuthProvider>
        <Outlet />
      </AuthProvider>
    ),
    children: [
      { path: '/app/entrenar/:petId/:fecha?', element: <TrainingDayPage /> },
      { path: '/app/mascotas/nueva', element: <p>Formulario de mascota</p> },
      { path: '/app/mascotas', element: <p>Lista de mascotas</p> },
      { path: '/app/mascotas/:petId/plan', element: <p>Editor del plan</p> },
    ],
  },
  { path: '/login', element: <p>Pantalla de acceso</p> },
];

const pathOf = (petId: string, date?: string) =>
  `/app/entrenar/${petId}${date === undefined ? '' : `/${date}`}`;
const renderPage = (path = pathOf(PET.id)) => renderRoutes(routes, path);
const loaded = () => screen.findByRole('tablist', { name: 'Turnos de entrenamiento' });
const renderLoaded = async (path?: string) => {
  const rendered = renderPage(path);
  await loaded();
  return rendered;
};

const tab = (name: RegExp) => screen.getByRole('tab', { name });
const selectedTab = () =>
  screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')!;
const shownDate = () => document.querySelector('time')?.getAttribute('datetime');
const panel = () => screen.getByRole('tabpanel');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue(ok([PET, OTHER]));
  days.getDay.mockImplementation(async (_petId, date) => ok(dayOf(date ?? TODAY)));
  days.scoreExercise.mockImplementation(async (_token, params, data) =>
    ok(
      logFor(EXERCISES[params.exerciseId]!, params.shift, {
        levelId: data.levelId,
        score: data.score,
        notes: data.notes ?? null,
      }),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('TrainingDayPage: carga y estructura', () => {
  it('sin fecha en la ruta carga hoy (Madrid) sin redirigir', async () => {
    const { router } = await renderLoaded();
    expect(days.getDay).toHaveBeenCalledTimes(1);
    expect(days.getDay).toHaveBeenCalledWith(PET.id, TODAY);
    expect(router.state.location.pathname).toBe(pathOf(PET.id));
    expect(shownDate()).toBe(TODAY);
    expect(screen.getByText('Es hoy')).toBeTruthy();
  });

  it('tiene un único h1 y el nombre de la mascota', async () => {
    await renderLoaded();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Entrenar' })).toBeTruthy();
    expect(screen.getByText('Entrenamiento de Luna')).toBeTruthy();
  });

  it('el selector de mascota lista todas las mascotas, también cuando solo hay una', async () => {
    await renderLoaded();
    const select = screen.getByRole('combobox', { name: 'Mascota' }) as HTMLSelectElement;
    expect(select.value).toBe(PET.id);
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Selecciona una mascota', 'Luna', 'Bruno']);
    cleanup();
    pets.listPets.mockResolvedValue(ok([PET]));
    await renderLoaded();
    expect(screen.getByRole('combobox', { name: 'Mascota' })).toBeTruthy();
  });

  it('los cuatro paneles están en el DOM y solo el seleccionado es visible', async () => {
    await renderLoaded();
    const all = screen.getAllByRole('tabpanel', { hidden: true });
    expect(all).toHaveLength(4);
    expect(all.filter((p) => !p.hasAttribute('hidden'))).toHaveLength(1);
    expect(panel()).toBe(all[2]); // tarde
  });

  it('cada aria-controls de las pestañas apunta a un panel existente', async () => {
    await renderLoaded();
    for (const t of screen.getAllByRole('tab')) {
      const target = document.getElementById(t.getAttribute('aria-controls') ?? '');
      expect(target?.getAttribute('role')).toBe('tabpanel');
      expect(target?.getAttribute('aria-labelledby')).toBe(t.id);
    }
  });

  it('jerarquía: h1, h2 por panel y h3 por tarjeta', async () => {
    await renderLoaded();
    expect(within(panel()).getByRole('heading', { level: 2, name: 'Tarde' })).toBeTruthy();
    expect(
      within(panel())
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['Sentado', 'Quieto']);
  });
});

describe('TrainingDayPage: turno inicial', () => {
  it('hoy, el turno de la hora de Madrid (12:00 → tarde)', async () => {
    await renderLoaded();
    expect(selectedTab().getAttribute('aria-label')).toMatch(/^Tarde/);
  });

  it('hoy por la mañana en Madrid → mañana', async () => {
    vi.setSystemTime(new Date('2026-11-04T07:00:00Z')); // 08:00
    await renderLoaded();
    expect(selectedTab().getAttribute('aria-label')).toMatch(/^Mañana/);
  });

  it('hoy a las 20:00 en Madrid → noche', async () => {
    vi.setSystemTime(new Date('2026-11-04T19:00:00Z'));
    await renderLoaded();
    expect(selectedTab().getAttribute('aria-label')).toMatch(/^Noche/);
  });

  it('un día anterior empieza en Casa', async () => {
    await renderLoaded(pathOf(PET.id, '2026-11-03'));
    expect(days.getDay).toHaveBeenCalledWith(PET.id, '2026-11-03');
    expect(selectedTab().getAttribute('aria-label')).toMatch(/^Casa/);
  });

  it('el turno se puede cambiar a mano y los cuatro se pueden consultar', async () => {
    await renderLoaded();
    for (const [name, heading] of [
      [/^Casa/, 'Casa'],
      [/^Mañana/, 'Mañana'],
      [/^Noche/, 'Noche'],
      [/^Tarde/, 'Tarde'],
    ] as const) {
      fireEvent.click(tab(name));
      expect(within(panel()).getByRole('heading', { level: 2, name: heading })).toBeTruthy();
    }
  });
});

describe('TrainingDayPage: fechas de la ruta', () => {
  it.each([
    ['futura', '2026-11-05'],
    ['anterior a 30 días', '2026-10-04'],
    ['inexistente', '2026-02-30'],
    ['mal formada', 'ayer'],
  ])('una fecha %s redirige a hoy sustituyendo la entrada del historial', async (_name, date) => {
    const { router } = await renderLoaded(pathOf(PET.id, date));
    expect(router.state.location.pathname).toBe(pathOf(PET.id, TODAY));
    expect(router.state.historyAction).toBe('REPLACE');
    expect(shownDate()).toBe(TODAY);
    expect(days.getDay).not.toHaveBeenCalledWith(PET.id, date);
  });

  it('las fechas de los extremos del intervalo no redirigen', async () => {
    const { router } = await renderLoaded(pathOf(PET.id, '2026-10-05'));
    expect(router.state.location.pathname).toBe(pathOf(PET.id, '2026-10-05'));
    expect(shownDate()).toBe('2026-10-05');
  });

  it('«hoy» es el de Madrid aunque en UTC aún sea el día anterior', async () => {
    vi.setSystemTime(new Date('2026-11-04T23:30:00Z')); // 00:30 del 5 en Madrid
    await renderLoaded();
    expect(days.getDay).toHaveBeenCalledWith(PET.id, '2026-11-05');
  });
});

describe('TrainingDayPage: navegación', () => {
  it('el navegador cambia la fecha de la ruta', async () => {
    const { router } = await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: /^Día anterior/ }));
    expect(router.state.location.pathname).toBe(pathOf(PET.id, '2026-11-03'));
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledWith(PET.id, '2026-11-03'));
    await loaded();
    expect(shownDate()).toBe('2026-11-03');
    expect(selectedTab().getAttribute('aria-label')).toMatch(/^Casa/);
  });

  it('«Hoy» devuelve al día actual', async () => {
    const { router } = await renderLoaded(pathOf(PET.id, '2026-10-20'));
    fireEvent.click(screen.getByRole('button', { name: 'Ir a hoy' }));
    expect(router.state.location.pathname).toBe(pathOf(PET.id, TODAY));
  });

  it('cambiar de mascota conserva la fecha', async () => {
    const { router } = await renderLoaded(pathOf(PET.id, '2026-11-02'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Mascota' }), {
      target: { value: OTHER.id },
    });
    expect(router.state.location.pathname).toBe(pathOf(OTHER.id, '2026-11-02'));
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledWith(OTHER.id, '2026-11-02'));
  });
});

describe('TrainingDayPage: carga, errores y estados vacíos', () => {
  it('mientras carga muestra un estado de carga y lo anuncia', async () => {
    const pending = deferred<Awaited<ReturnType<typeof dayService.getDay>>>();
    days.getDay.mockReturnValue(pending.promise);
    renderPage();
    expect(await screen.findAllByText('Cargando el entrenamiento…')).toHaveLength(2); // visible + anuncio
    expect(screen.queryByRole('tablist')).toBeNull();
    pending.resolve(ok(dayOf(TODAY)));
    await loaded();
    expect(screen.queryByText('Cargando el entrenamiento…')).toBeNull();
  });

  it('una mascota inexistente muestra «Mascota no encontrada»', async () => {
    days.getDay.mockResolvedValue({ kind: 'not_found' });
    renderPage();
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Mascota no encontrada' }),
    ).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByRole('link', { name: 'Ver mis mascotas' }).getAttribute('href')).toBe(
      '/app/mascotas',
    );
  });

  it('un error de red muestra un aviso y permite reintentar', async () => {
    days.getDay.mockResolvedValueOnce({ kind: 'error' });
    renderPage();
    expect(
      await screen.findByText('No hemos podido cargar el entrenamiento. Inténtalo de nuevo.'),
    ).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await loaded();
    expect(days.getDay).toHaveBeenCalledTimes(2);
  });

  it('los bloques de carga y error no añaden regiones vivas propias', async () => {
    days.getDay.mockResolvedValue({ kind: 'error' });
    renderPage();
    await screen.findByText('No hemos podido cargar el entrenamiento. Inténtalo de nuevo.');
    expect(document.querySelectorAll('[role="alert"], [role="status"]')).toHaveLength(0);
  });

  it('el anuncio de la página resume el resultado en una región polite', async () => {
    await renderLoaded();
    const region = document.querySelector('.sr-only[aria-live="polite"]')!;
    expect(region.textContent).toBe(
      'Entrenamiento de Luna del Miércoles, 4 de noviembre de 2026 cargado: 1 de 4 ejercicios puntuados.',
    );
  });

  it('el anuncio refleja un error', async () => {
    days.getDay.mockResolvedValue({ kind: 'error' });
    renderPage();
    await screen.findByText('No hemos podido cargar el entrenamiento. Inténtalo de nuevo.');
    expect(document.querySelector('.sr-only[aria-live="polite"]')?.textContent).toBe(
      'No hemos podido cargar el entrenamiento.',
    );
  });

  it('sin mascotas muestra un mensaje y una acción para añadir una', async () => {
    pets.listPets.mockResolvedValue(ok([]));
    renderPage();
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Aún no tienes mascotas' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Añadir mascota' }).getAttribute('href')).toBe(
      '/app/mascotas/nueva',
    );
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('un error al cargar las mascotas permite reintentar', async () => {
    pets.listPets.mockResolvedValueOnce({ kind: 'error' });
    renderPage();
    expect(await screen.findByText('No hemos podido cargar tus mascotas.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('combobox', { name: 'Mascota' })).toBeTruthy();
    expect(pets.listPets).toHaveBeenCalledTimes(2);
  });

  it('un turno sin ejercicios muestra un estado vacío con enlace al plan', async () => {
    days.getDay.mockResolvedValue(
      ok(dayOf(TODAY, { shifts: TRAINING_SHIFTS.map((s) => shiftOf(s, [])), legacyLogs: [] })),
    );
    await renderLoaded();
    expect(within(panel()).getByText(/No hay ejercicios en este turno/)).toBeTruthy();
    expect(within(panel()).getByRole('link', { name: 'Editar el plan' }).getAttribute('href')).toBe(
      `/app/mascotas/${PET.id}/plan`,
    );
    expect(screen.queryByText('Registros sin turno')).toBeNull();
  });
});

describe('TrainingDayPage: contenido de los turnos', () => {
  it('un turno activo muestra una tarjeta editable por ejercicio', async () => {
    await renderLoaded();
    expect(within(panel()).getAllByRole('article')).toHaveLength(2);
    expect(within(panel()).getByRole('button', { name: 'Guardar Sentado' })).toBeTruthy();
    expect(within(panel()).getByRole('button', { name: 'Guardar Quieto' })).toBeTruthy();
  });

  it('las tarjetas muestran lo guardado', async () => {
    await renderLoaded();
    fireEvent.click(tab(/^Mañana/));
    const card = within(panel()).getByRole('article', { name: 'Sentado' });
    expect(
      (within(card).getByRole('textbox', { name: 'Observaciones' }) as HTMLTextAreaElement).value,
    ).toBe('Bien por la mañana');
    expect((within(card).getByRole('radio', { name: /^3 —/ }) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it('un turno desactivado se muestra en solo lectura, con aviso y sin controles de edición', async () => {
    await renderLoaded();
    fireEvent.click(tab(/^Noche/));
    const view = within(panel());
    expect(view.getByText(/Este turno está desactivado/)).toBeTruthy();
    expect(view.getByRole('link', { name: 'Activarlo en el plan' }).getAttribute('href')).toBe(
      `/app/mascotas/${PET.id}/plan`,
    );
    expect(view.getByRole('article', { name: 'Sentado' })).toBeTruthy();
    expect(view.getByText(/4 de 4/)).toBeTruthy();
    expect(view.queryByRole('button')).toBeNull();
    expect(view.queryByRole('radio')).toBeNull();
    expect(view.queryByRole('textbox')).toBeNull();
    expect(view.queryByRole('combobox')).toBeNull();
  });

  it('un ejercicio del plan sin puntuar en un turno desactivado indica «Sin puntuar»', async () => {
    days.getDay.mockResolvedValue(
      ok(
        dayOf(TODAY, {
          shifts: TRAINING_SHIFTS.map((s) => shiftOf(s, [entry(QUIETO)], s !== 'tarde')),
        }),
      ),
    );
    await renderLoaded();
    expect(within(panel()).getByText('Sin puntuar')).toBeTruthy();
    expect(within(panel()).queryByRole('button')).toBeNull();
  });

  it('los ejercicios retirados con registro aparecen como históricos de solo lectura', async () => {
    await renderLoaded();
    fireEvent.click(tab(/^Mañana/));
    const retired = within(panel()).getByRole('region', { name: 'Ejercicios retirados del plan' });
    const card = within(retired).getByRole('article', { name: 'Junto' });
    expect(within(card).getByText('Fuera del plan actual')).toBeTruthy();
    expect(within(card).queryByRole('button')).toBeNull();
    // La tarjeta editable del plan sigue ahí, solo una.
    expect(within(panel()).getByRole('button', { name: 'Guardar Sentado' })).toBeTruthy();
    expect(within(panel()).queryByRole('button', { name: 'Guardar Junto' })).toBeNull();
  });

  it('los registros sin turno aparecen en una sección independiente y de solo lectura', async () => {
    await renderLoaded();
    const section = screen.getByRole('region', { name: 'Registros sin turno' });
    expect(within(section).getByText('Quieto')).toBeTruthy();
    expect(within(section).getByText('Sesión antigua')).toBeTruthy();
    expect(within(section).queryByRole('button')).toBeNull();
    // Fuera de los paneles de turno.
    for (const p of screen.getAllByRole('tabpanel', { hidden: true })) {
      expect(p.contains(section)).toBe(false);
    }
  });

  it('sin registros sin turno no hay sección', async () => {
    days.getDay.mockResolvedValue(ok(dayOf(TODAY, { legacyLogs: [] })));
    await renderLoaded();
    expect(screen.queryByText('Registros sin turno')).toBeNull();
  });

  it('las pestañas muestran los resúmenes de cada turno', async () => {
    await renderLoaded();
    expect(tab(/^Casa/).getAttribute('aria-label')).toBe('Casa: 0 puntuados, 1 pendiente');
    expect(tab(/^Mañana/).getAttribute('aria-label')).toBe('Mañana: 1 puntuado, 0 pendientes');
    expect(tab(/^Noche/).getAttribute('aria-label')).toBe(
      'Noche: 1 puntuado, 0 pendientes, turno desactivado',
    );
  });
});

type ScoreOutcome = Awaited<ReturnType<typeof dayService.scoreExercise>>;

const card = (name: string) => within(panel()).getByRole('article', { name });
const levelSelect = (name: string) =>
  within(card(name)).getByRole('combobox', { name: /Nivel/ }) as HTMLSelectElement;
const notesBox = (name: string) =>
  within(card(name)).getByRole('textbox', { name: 'Observaciones' }) as HTMLTextAreaElement;
const saveButton = (name: string) =>
  within(card(name)).getByRole('button', { name: `Guardar ${name}` }) as HTMLButtonElement;
const fillCard = (name: string, exercise: Exercise, score = 3, notes?: string) => {
  fireEvent.change(levelSelect(name), { target: { value: exercise.levels[0]!.id } });
  fireEvent.click(within(card(name)).getByRole('radio', { name: new RegExp(`^${score} —`) }));
  if (notes !== undefined) fireEvent.change(notesBox(name), { target: { value: notes } });
};
const savedLog = (exercise: Exercise, score = 3, notes: string | null = null) =>
  ok(logFor(exercise, 'tarde', { score, notes, levelId: exercise.levels[0]!.id }));
const liveText = () => document.querySelector('[aria-live="polite"]')?.textContent;
const dialog = () => screen.queryByRole('alertdialog');

describe('TrainingDayPage: guardado individual', () => {
  beforeEach(() => {
    days.scoreExercise.mockImplementation(async (_token, params, data) =>
      ok(
        logFor(EXERCISES[params.exerciseId]!, params.shift, {
          levelId: data.levelId,
          score: data.score,
          notes: data.notes ?? null,
        }),
      ),
    );
  });

  it('guarda una tarjeta con el formato que espera el servicio y muestra el registro devuelto', async () => {
    await renderLoaded();
    fillCard('Sentado', SENTADO, 3, '  Muy bien  ');
    expect(within(card('Sentado')).getByText('Cambios sin guardar')).toBeTruthy();
    fireEvent.click(saveButton('Sentado'));
    expect(await within(card('Sentado')).findByText('Puntuación guardada')).toBeTruthy();
    expect(days.scoreExercise).toHaveBeenCalledTimes(1);
    expect(days.scoreExercise).toHaveBeenCalledWith(
      SESSION.csrfToken,
      { petId: PET.id, date: TODAY, shift: 'tarde', exerciseId: SENTADO.id },
      { levelId: SENTADO.levels[0]!.id, score: 3, notes: 'Muy bien' },
    );
    expect(saveButton('Sentado').disabled).toBe(true);
    expect(notesBox('Sentado').value).toBe('Muy bien');
    expect(
      (within(card('Sentado')).getByRole('radio', { name: /^3 —/ }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it('no recarga el día después de guardar', async () => {
    await renderLoaded();
    fillCard('Sentado', SENTADO);
    fireEvent.click(saveButton('Sentado'));
    await within(card('Sentado')).findByText('Puntuación guardada');
    expect(days.getDay).toHaveBeenCalledTimes(1);
  });

  it('la puntuación 0 es válida y se envía', async () => {
    await renderLoaded();
    fillCard('Sentado', SENTADO, 0);
    expect(saveButton('Sentado').disabled).toBe(false);
    fireEvent.click(saveButton('Sentado'));
    await within(card('Sentado')).findByText('Puntuación guardada');
    expect(days.scoreExercise.mock.calls[0]?.[2]).toEqual({
      levelId: SENTADO.levels[0]!.id,
      score: 0,
      notes: null,
    });
  });

  it('no se puede guardar con datos incompletos o inválidos', async () => {
    await renderLoaded();
    fireEvent.click(within(card('Sentado')).getByRole('radio', { name: /^2 —/ })); // sin nivel
    expect(saveButton('Sentado').disabled).toBe(true);
    fireEvent.click(saveButton('Sentado'));
    fireEvent.change(levelSelect('Sentado'), { target: { value: SENTADO.levels[0]!.id } });
    fireEvent.change(notesBox('Sentado'), { target: { value: 'a'.repeat(1001) } });
    expect(saveButton('Sentado').disabled).toBe(true);
    expect(days.scoreExercise).not.toHaveBeenCalled();
  });

  it('un doble clic envía una sola petición y bloquea la tarjeta mientras guarda', async () => {
    const pending = deferred<ScoreOutcome>();
    days.scoreExercise.mockReturnValue(pending.promise);
    await renderLoaded();
    fillCard('Sentado', SENTADO);
    fireEvent.click(saveButton('Sentado'));
    fireEvent.click(saveButton('Sentado'));
    expect(days.scoreExercise).toHaveBeenCalledTimes(1);
    expect(saveButton('Sentado').textContent).toBe('Guardando…');
    expect(saveButton('Sentado').disabled).toBe(true);
    await act(async () => {
      pending.resolve(savedLog(SENTADO));
    });
    expect(await within(card('Sentado')).findByText('Puntuación guardada')).toBeTruthy();
    expect(days.scoreExercise).toHaveBeenCalledTimes(1);
  });

  it('varias tarjetas se guardan en paralelo sin bloquearse entre sí', async () => {
    const first = deferred<ScoreOutcome>();
    const second = deferred<ScoreOutcome>();
    days.scoreExercise.mockImplementation((_token, params) =>
      params.exerciseId === SENTADO.id ? first.promise : second.promise,
    );
    await renderLoaded();
    fillCard('Sentado', SENTADO, 3);
    fillCard('Quieto', QUIETO, 4);
    fireEvent.click(saveButton('Sentado'));
    // Mientras la primera guarda, la segunda sigue disponible.
    expect(saveButton('Quieto').disabled).toBe(false);
    expect(levelSelect('Quieto').disabled).toBe(false);
    fireEvent.click(saveButton('Quieto'));
    expect(days.scoreExercise).toHaveBeenCalledTimes(2);
    expect(saveButton('Sentado').textContent).toBe('Guardando…');
    expect(saveButton('Quieto').textContent).toBe('Guardando…');

    // Responden en orden inverso.
    await act(async () => {
      second.resolve(savedLog(QUIETO, 4));
    });
    expect(await within(card('Quieto')).findByText('Puntuación guardada')).toBeTruthy();
    expect(saveButton('Sentado').textContent).toBe('Guardando…');
    await act(async () => {
      first.resolve(savedLog(SENTADO, 3));
    });
    expect(await within(card('Sentado')).findByText('Puntuación guardada')).toBeTruthy();
    expect(
      (within(card('Quieto')).getByRole('radio', { name: /^4 —/ }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it('guardar una tarjeta conserva los borradores de las demás, también en otros turnos', async () => {
    await renderLoaded();
    fillCard('Sentado', SENTADO, 3);
    fillCard('Quieto', QUIETO, 1, 'Pendiente de guardar');
    fireEvent.click(tab(/^Casa/));
    fillCard('Sentado', SENTADO, 2);
    fireEvent.click(tab(/^Tarde/));

    fireEvent.click(saveButton('Sentado'));
    await within(card('Sentado')).findByText('Puntuación guardada');

    expect(within(card('Quieto')).getByText('Cambios sin guardar')).toBeTruthy();
    expect(notesBox('Quieto').value).toBe('Pendiente de guardar');
    fireEvent.click(tab(/^Casa/));
    expect(within(card('Sentado')).getByText('Cambios sin guardar')).toBeTruthy();
    expect(
      (within(card('Sentado')).getByRole('radio', { name: /^2 —/ }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it('lo escrito en la tarjeta mientras se guarda no se pierde al llegar la respuesta', async () => {
    const pending = deferred<ScoreOutcome>();
    days.scoreExercise.mockReturnValue(pending.promise);
    await renderLoaded();
    fillCard('Sentado', SENTADO, 3);
    fireEvent.click(saveButton('Sentado'));
    // Un cambio posterior al envío (los controles están bloqueados en la interfaz, pero el estado
    // debe resistir igualmente que llegue).
    fireEvent.change(notesBox('Sentado'), {
      target: { value: 'Nota escrita durante el guardado' },
    });
    await act(async () => {
      pending.resolve(savedLog(SENTADO, 3));
    });
    await vi.waitFor(() => expect(saveButton('Sentado').textContent).toBe('Guardar'));
    expect(notesBox('Sentado').value).toBe('Nota escrita durante el guardado');
    expect(within(card('Sentado')).getByText('Cambios sin guardar')).toBeTruthy();
    expect(saveButton('Sentado').disabled).toBe(false);
  });

  it('si no hay cambios posteriores, la tarjeta queda limpia y sin borrador', async () => {
    await renderLoaded();
    fillCard('Sentado', SENTADO);
    fireEvent.click(saveButton('Sentado'));
    await within(card('Sentado')).findByText('Puntuación guardada');
    // Sin cambios pendientes se puede salir sin aviso.
    fireEvent.click(screen.getByRole('button', { name: /^Día anterior/ }));
    await loaded();
    expect(dialog()).toBeNull();
  });
});

describe('TrainingDayPage: errores de guardado', () => {
  const fail = async (outcome: ScoreOutcome) => {
    days.scoreExercise.mockResolvedValueOnce(outcome);
    await renderLoaded();
    fillCard('Sentado', SENTADO, 3, 'Mi nota');
    fireEvent.click(saveButton('Sentado'));
    await within(card('Sentado')).findByRole('alert');
  };
  const draftKept = () => {
    expect(notesBox('Sentado').value).toBe('Mi nota');
    expect(within(card('Sentado')).getByText('Cambios sin guardar')).toBeTruthy();
    expect(
      (within(card('Sentado')).getByRole('radio', { name: /^3 —/ }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(saveButton('Sentado').disabled).toBe(false);
  };
  const reloadButton = () => screen.queryByRole('button', { name: 'Recargar el día' });

  it('400: muestra los datos no válidos y conserva el borrador', async () => {
    await fail({ kind: 'validation', fieldErrors: { score: 'La puntuación no es válida' } });
    expect(within(card('Sentado')).getByRole('alert').textContent).toMatch(
      /no son válidos.*La puntuación no es válida/,
    );
    draftKept();
    expect(reloadButton()).toBeNull();
  });

  it('401/403: pide volver a iniciar sesión, vuelve a comprobar la sesión y conserva el borrador', async () => {
    days.scoreExercise.mockResolvedValueOnce({ kind: 'unauthenticated' });
    await renderLoaded();
    fillCard('Sentado', SENTADO, 3, 'Mi nota');
    const calls = auth.fetchSession.mock.calls.length;
    fireEvent.click(saveButton('Sentado'));
    await within(card('Sentado')).findByRole('alert');
    expect(within(card('Sentado')).getByRole('alert').textContent).toMatch(
      /No se ha podido autorizar la operación/,
    );
    await vi.waitFor(() => expect(auth.fetchSession.mock.calls.length).toBeGreaterThan(calls));
    draftKept();
  });

  it('404: indica que ya no está disponible y ofrece recargar el día', async () => {
    await fail({ kind: 'not_found' });
    expect(within(card('Sentado')).getByRole('alert').textContent).toMatch(
      /ya no están disponibles/,
    );
    expect(reloadButton()).toBeTruthy();
    draftKept();
  });

  it('409 SHIFT_DISABLED: dice que el turno se desactivó y ofrece recargar', async () => {
    await fail({ kind: 'conflict_code', code: 'SHIFT_DISABLED' });
    expect(within(card('Sentado')).getByRole('alert').textContent).toMatch(
      /turno se ha desactivado/,
    );
    expect(reloadButton()).toBeTruthy();
    draftKept();
  });

  it('409 EXERCISE_NOT_IN_PLAN: dice que el ejercicio ya no está en el plan y ofrece recargar', async () => {
    await fail({ kind: 'conflict_code', code: 'EXERCISE_NOT_IN_PLAN' });
    expect(within(card('Sentado')).getByRole('alert').textContent).toMatch(
      /ya no está en el plan de este turno/,
    );
    expect(reloadButton()).toBeTruthy();
    draftKept();
  });

  it('error de red o inesperado: mensaje genérico, borrador intacto y sin recarga', async () => {
    await fail({ kind: 'error' });
    expect(within(card('Sentado')).getByRole('alert').textContent).toMatch(
      /No hemos podido guardar «Sentado»/,
    );
    expect(reloadButton()).toBeNull();
    draftKept();
  });

  it('se puede reintentar tras un error y el aviso desaparece', async () => {
    await fail({ kind: 'error' });
    fireEvent.click(saveButton('Sentado'));
    expect(await within(card('Sentado')).findByText('Puntuación guardada')).toBeTruthy();
    expect(within(card('Sentado')).queryByRole('alert')).toBeNull();
    expect(days.scoreExercise).toHaveBeenCalledTimes(2);
  });

  it('editar la tarjeta retira su aviso de error', async () => {
    await fail({ kind: 'error' });
    fireEvent.change(notesBox('Sentado'), { target: { value: 'Mi nota 2' } });
    expect(within(card('Sentado')).queryByRole('alert')).toBeNull();
  });

  it('un error en una tarjeta no afecta a las demás', async () => {
    days.scoreExercise.mockImplementation(async (_t, params) =>
      params.exerciseId === SENTADO.id ? { kind: 'error' } : savedLog(QUIETO, 4),
    );
    await renderLoaded();
    fillCard('Sentado', SENTADO, 3);
    fillCard('Quieto', QUIETO, 4);
    fireEvent.click(saveButton('Sentado'));
    fireEvent.click(saveButton('Quieto'));
    await within(card('Sentado')).findByRole('alert');
    expect(await within(card('Quieto')).findByText('Puntuación guardada')).toBeTruthy();
    expect(within(card('Quieto')).queryByRole('alert')).toBeNull();
  });

  it('la recarga manual conserva los borradores editables y retira el aviso', async () => {
    await fail({ kind: 'conflict_code', code: 'EXERCISE_NOT_IN_PLAN' });
    fireEvent.click(reloadButton()!);
    await vi.waitFor(() =>
      expect(liveText()).toBe('Día recargado. Tus cambios sin guardar se conservan.'),
    );
    expect(reloadButton()).toBeNull();
    expect(days.getDay).toHaveBeenCalledTimes(2);
    draftKept();
    expect(within(card('Sentado')).queryByRole('alert')).toBeNull();
  });

  it('la recarga descarta, avisando, los borradores de tarjetas que ya no se pueden editar', async () => {
    await fail({ kind: 'conflict_code', code: 'SHIFT_DISABLED' });
    const disabled = dayOf(TODAY, {
      shifts: dayOf(TODAY).shifts.map((s) => (s.shift === 'tarde' ? { ...s, enabled: false } : s)),
    });
    days.getDay.mockResolvedValue(ok(disabled));
    fireEvent.click(reloadButton()!);
    await vi.waitFor(() =>
      expect(liveText()).toBe(
        'Día recargado. Se han descartado los cambios de 1 ejercicio que ya no se puede editar.',
      ),
    );
    expect(
      screen.getAllByText(/Se han descartado los cambios de 1 ejercicio/).length,
    ).toBeGreaterThanOrEqual(1);
    expect(within(panel()).getByText(/Este turno está desactivado/)).toBeTruthy();
    expect(within(panel()).queryByRole('button', { name: 'Guardar Sentado' })).toBeNull();
    // Sin cambios editables, ya no hay protección de navegación.
    fireEvent.click(screen.getByRole('button', { name: /^Día anterior/ }));
    await loaded();
    expect(dialog()).toBeNull();
  });

  it('si la recarga falla, avisa, mantiene el botón y conserva los borradores', async () => {
    await fail({ kind: 'not_found' });
    days.getDay.mockResolvedValue({ kind: 'error' });
    fireEvent.click(reloadButton()!);
    expect((await screen.findAllByText(/No hemos podido recargar el día/)).length).toBeGreaterThan(
      0,
    );
    expect(reloadButton()).toBeTruthy();
    draftKept();
  });
});

describe('TrainingDayPage: protección de cambios sin guardar', () => {
  const previousDay = () => screen.getByRole('button', { name: /^Día anterior/ });
  const dirtyCard = () => fillCard('Sentado', SENTADO, 3, 'Sin guardar');

  it('sin cambios, cambiar de fecha no pregunta', async () => {
    const { router } = await renderLoaded();
    fireEvent.click(previousDay());
    expect(dialog()).toBeNull();
    expect(router.state.location.pathname).toBe(pathOf(PET.id, '2026-11-03'));
  });

  it('con cambios, cambiar de fecha muestra el aviso de «Entrenar» y no navega', async () => {
    const { router } = await renderLoaded();
    dirtyCard();
    fireEvent.click(previousDay());
    const box = await screen.findByRole('alertdialog');
    expect(within(box).getByText(/Si cambias de día ahora/)).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Seguir en este día' })).toBeTruthy();
    expect(router.state.location.pathname).toBe(pathOf(PET.id));
    expect(days.getDay).toHaveBeenCalledTimes(1);
  });

  it('cancelar conserva fecha, mascota, turno y todos los borradores', async () => {
    const { router } = await renderLoaded();
    dirtyCard();
    fillCard('Quieto', QUIETO, 1, 'Otro borrador');
    previousDay().focus();
    fireEvent.click(previousDay());
    fireEvent.click(await screen.findByRole('button', { name: 'Seguir en este día' }));
    expect(dialog()).toBeNull();
    expect(router.state.location.pathname).toBe(pathOf(PET.id));
    expect(shownDate()).toBe(TODAY);
    expect(selectedTab().getAttribute('aria-label')).toMatch(/^Tarde/);
    expect(notesBox('Sentado').value).toBe('Sin guardar');
    expect(notesBox('Quieto').value).toBe('Otro borrador');
    expect(days.getDay).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(previousDay());
  });

  it('Escape equivale a seguir en este día', async () => {
    const { router } = await renderLoaded();
    dirtyCard();
    fireEvent.click(previousDay());
    await screen.findByRole('alertdialog');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(dialog()).toBeNull();
    expect(router.state.location.pathname).toBe(pathOf(PET.id));
  });

  it('confirmar cambia de día, descarta los borradores y recalcula el turno inicial', async () => {
    const { router } = await renderLoaded();
    dirtyCard();
    fireEvent.click(previousDay());
    fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de día sin guardar' }));
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(pathOf(PET.id, '2026-11-03')),
    );
    await loaded();
    expect(dialog()).toBeNull();
    expect(days.getDay).toHaveBeenCalledWith(PET.id, '2026-11-03');
    expect(shownDate()).toBe('2026-11-03');
    expect(selectedTab().getAttribute('aria-label')).toMatch(/^Casa/);
    // Los borradores del día anterior no se mezclan con el nuevo.
    fireEvent.click(tab(/^Tarde/));
    expect(notesBox('Sentado').value).toBe('');
    expect(within(card('Sentado')).queryByText('Cambios sin guardar')).toBeNull();
  });

  it('cambiar de mascota con cambios usa el aviso de mascota y, al confirmar, carga la otra', async () => {
    const { router } = await renderLoaded();
    dirtyCard();
    fireEvent.change(screen.getByRole('combobox', { name: 'Mascota' }), {
      target: { value: OTHER.id },
    });
    const box = await screen.findByRole('alertdialog');
    expect(within(box).getByText(/Si cambias de mascota ahora/)).toBeTruthy();
    expect(router.state.location.pathname).toBe(pathOf(PET.id));
    expect((screen.getByRole('combobox', { name: 'Mascota' }) as HTMLSelectElement).value).toBe(
      PET.id,
    );
    fireEvent.click(within(box).getByRole('button', { name: 'Cambiar de mascota sin guardar' }));
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledWith(OTHER.id, TODAY));
    expect(router.state.location.pathname).toBe(pathOf(OTHER.id, TODAY));
    await loaded();
    expect(screen.getByText('Entrenamiento de Bruno')).toBeTruthy();
    expect(notesBox('Sentado').value).toBe('');
  });

  it('cambiar de mascota sin cambios no pregunta', async () => {
    await renderLoaded();
    fireEvent.change(screen.getByRole('combobox', { name: 'Mascota' }), {
      target: { value: OTHER.id },
    });
    expect(dialog()).toBeNull();
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledWith(OTHER.id, TODAY));
  });

  it('salir de Entrenar con cambios muestra el aviso de salida; cancelar se queda', async () => {
    const { router } = await renderLoaded();
    dirtyCard();
    await act(async () => {
      void router.navigate('/app/mascotas');
    });
    const box = await screen.findByRole('alertdialog');
    expect(within(box).getByText(/Si sales de Entrenar ahora/)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Seguir entrenando' }));
    expect(router.state.location.pathname).toBe(pathOf(PET.id));
    expect(notesBox('Sentado').value).toBe('Sin guardar');
  });

  it('confirmar la salida abandona la pantalla', async () => {
    const { router } = await renderLoaded();
    dirtyCard();
    await act(async () => {
      void router.navigate('/app/mascotas');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    expect(await screen.findByText('Lista de mascotas')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/app/mascotas');
  });

  it('los enlaces hacia el plan también están protegidos', async () => {
    const { router } = await renderLoaded();
    dirtyCard();
    fireEvent.click(tab(/^Noche/));
    fireEvent.click(within(panel()).getByRole('link', { name: 'Activarlo en el plan' }));
    const box = await screen.findByRole('alertdialog');
    expect(within(box).getByText(/Si sales de Entrenar ahora/)).toBeTruthy();
    expect(router.state.location.pathname).toBe(pathOf(PET.id));
    fireEvent.click(within(box).getByRole('button', { name: 'Salir sin guardar' }));
    expect(await screen.findByText('Editor del plan')).toBeTruthy();
  });

  it('cambiar de pestaña no pregunta y conserva los borradores', async () => {
    await renderLoaded();
    dirtyCard();
    for (const name of [/^Casa/, /^Mañana/, /^Noche/, /^Tarde/]) {
      fireEvent.click(tab(name));
      expect(dialog()).toBeNull();
    }
    expect(notesBox('Sentado').value).toBe('Sin guardar');
    expect(within(card('Sentado')).getByText('Cambios sin guardar')).toBeTruthy();
  });

  it('descartar el último borrador quita la protección', async () => {
    await renderLoaded();
    dirtyCard();
    fireEvent.click(
      within(card('Sentado')).getByRole('button', { name: 'Descartar cambios de Sentado' }),
    );
    fireEvent.click(previousDay());
    expect(dialog()).toBeNull();
  });

  it('un guardado en curso también protege la salida, con su propio aviso', async () => {
    const pending = deferred<ScoreOutcome>();
    days.scoreExercise.mockReturnValue(pending.promise);
    const { router } = await renderLoaded();
    dirtyCard();
    fireEvent.click(saveButton('Sentado'));
    fireEvent.click(previousDay());
    const box = await screen.findByRole('alertdialog');
    expect(within(box).getByText('Hay un guardado en curso')).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Esperar' }));
    expect(router.state.location.pathname).toBe(pathOf(PET.id));
    expect(saveButton('Sentado').textContent).toBe('Guardando…');
    await act(async () => {
      pending.resolve(savedLog(SENTADO, 3, 'Sin guardar'));
    });
    await within(card('Sentado')).findByText('Puntuación guardada');
    // Terminado el guardado, ya no hay nada que proteger.
    fireEvent.click(previousDay());
    expect(dialog()).toBeNull();
  });

  it('salir con un guardado en curso no provoca errores cuando llega la respuesta', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pending = deferred<ScoreOutcome>();
    days.scoreExercise.mockReturnValue(pending.promise);
    await renderLoaded();
    dirtyCard();
    fireEvent.click(saveButton('Sentado'));
    fireEvent.click(previousDay());
    fireEvent.click(await screen.findByRole('button', { name: 'Salir de todos modos' }));
    await loaded();
    await act(async () => {
      pending.resolve(savedLog(SENTADO, 3));
    });
    expect(shownDate()).toBe('2026-11-03');
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('una respuesta de guardado de una fecha anterior no toca la nueva fecha', async () => {
    const pending = deferred<ScoreOutcome>();
    days.scoreExercise.mockReturnValue(pending.promise);
    await renderLoaded();
    dirtyCard();
    fireEvent.click(saveButton('Sentado'));
    fireEvent.click(previousDay());
    fireEvent.click(await screen.findByRole('button', { name: 'Salir de todos modos' }));
    await loaded();
    await act(async () => {
      pending.resolve(savedLog(SENTADO, 3));
    });
    fireEvent.click(tab(/^Tarde/));
    expect(within(card('Sentado')).queryByText('Puntuación guardada')).toBeNull();
  });
});

describe('TrainingDayPage: anuncios accesibles', () => {
  it('hay una única región aria-live en toda la página', async () => {
    await renderLoaded();
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1);
    expect(document.querySelector('[aria-live]')?.getAttribute('aria-live')).toBe('polite');
  });

  it('anuncia la fecha al cargar', async () => {
    await renderLoaded(pathOf(PET.id, '2026-11-03'));
    expect(liveText()).toBe(
      'Entrenamiento de Luna del Martes, 3 de noviembre de 2026 cargado: 1 de 4 ejercicios puntuados.',
    );
  });

  it('anuncia el cambio de turno con sus contadores', async () => {
    await renderLoaded();
    fireEvent.click(tab(/^Noche/));
    expect(liveText()).toBe('Turno Noche (desactivado): 1 puntuados, 0 pendientes.');
    fireEvent.click(tab(/^Casa/));
    expect(liveText()).toBe('Turno Casa: 0 puntuados, 1 pendientes.');
  });

  it('anuncia el inicio y el fin del guardado', async () => {
    const pending = deferred<ScoreOutcome>();
    days.scoreExercise.mockReturnValue(pending.promise);
    await renderLoaded();
    fillCard('Sentado', SENTADO);
    fireEvent.click(saveButton('Sentado'));
    expect(liveText()).toBe('Guardando Sentado…');
    await act(async () => {
      pending.resolve(savedLog(SENTADO));
    });
    await vi.waitFor(() => expect(liveText()).toBe('Sentado guardado.'));
  });

  it('los errores y conflictos los anuncia la alerta de la tarjeta; la región se vacía', async () => {
    days.scoreExercise.mockResolvedValueOnce({ kind: 'error' });
    await renderLoaded();
    fillCard('Sentado', SENTADO);
    fireEvent.click(saveButton('Sentado'));
    await within(card('Sentado')).findByRole('alert');
    expect(liveText()).toBe('');
    days.scoreExercise.mockResolvedValueOnce({ kind: 'conflict_code', code: 'SHIFT_DISABLED' });
    fireEvent.click(saveButton('Sentado'));
    await vi.waitFor(() =>
      expect(within(card('Sentado')).getByRole('alert').textContent).toMatch(/desactivado/),
    );
    expect(liveText()).toBe('');
  });

  it('al cambiar de fecha el anuncio vuelve al de la nueva carga, no al del suceso anterior', async () => {
    await renderLoaded();
    fireEvent.click(tab(/^Noche/));
    fireEvent.click(screen.getByRole('button', { name: /^Día anterior/ }));
    await vi.waitFor(() =>
      expect(liveText()).toMatch(/del Martes, 3 de noviembre de 2026 cargado/),
    );
  });

  it('el navegador de fechas no aporta regiones vivas propias', async () => {
    await renderLoaded();
    const nav = screen.getByRole('navigation', { name: 'Navegación por días' });
    expect(nav.querySelector('[aria-live]')).toBeNull();
  });
});

describe('TrainingDayPage: respuestas obsoletas', () => {
  type DayOutcome = Awaited<ReturnType<typeof dayService.getDay>>;
  const marked = (date: string, name: string): TrainingDay =>
    dayOf(date, {
      shifts: TRAINING_SHIFTS.map((s) => shiftOf(s, [entry({ ...SENTADO, name })])),
      legacyLogs: [],
    });

  it('si cambia la fecha mientras hay una petición pendiente, la respuesta antigua se ignora', async () => {
    const slow = deferred<DayOutcome>();
    days.getDay.mockImplementation(async (_id, date) =>
      date === '2026-11-03' ? slow.promise : ok(marked(date ?? TODAY, `Día ${date}`)),
    );
    const { router } = renderPage(pathOf(PET.id, '2026-11-03'));
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledWith(PET.id, '2026-11-03'));

    await act(async () => {
      await router.navigate(pathOf(PET.id, '2026-11-02'));
    });
    await loaded();
    expect(screen.getAllByRole('heading', { level: 3 })[0]?.textContent).toBe('Día 2026-11-02');

    await act(async () => {
      slow.resolve(ok(marked('2026-11-03', 'Día 2026-11-03')));
    });
    expect(screen.queryByText('Día 2026-11-03')).toBeNull();
    expect(screen.getAllByRole('heading', { level: 3 })[0]?.textContent).toBe('Día 2026-11-02');
    expect(shownDate()).toBe('2026-11-02');
  });

  it('si cambia la mascota mientras hay una petición pendiente, la respuesta antigua se ignora', async () => {
    const slow = deferred<DayOutcome>();
    days.getDay.mockImplementation(async (petId, date) =>
      petId === PET.id ? slow.promise : ok(marked(date ?? TODAY, 'Ejercicio de Bruno')),
    );
    const { router } = renderPage(pathOf(PET.id));
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledWith(PET.id, TODAY));

    await act(async () => {
      await router.navigate(pathOf(OTHER.id));
    });
    await loaded();
    expect(screen.getAllByRole('heading', { level: 3 })[0]?.textContent).toBe('Ejercicio de Bruno');

    await act(async () => {
      slow.resolve(ok(marked(TODAY, 'Ejercicio de Luna')));
    });
    expect(screen.queryByText('Ejercicio de Luna')).toBeNull();
    expect(screen.getByText('Entrenamiento de Bruno')).toBeTruthy();
  });

  it('una respuesta antigua con error tampoco pisa los datos de la fecha actual', async () => {
    const slow = deferred<DayOutcome>();
    days.getDay.mockImplementation(async (_id, date) =>
      date === '2026-11-03' ? slow.promise : ok(dayOf(date ?? TODAY)),
    );
    const { router } = renderPage(pathOf(PET.id, '2026-11-03'));
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledWith(PET.id, '2026-11-03'));
    await act(async () => {
      await router.navigate(pathOf(PET.id, '2026-11-02'));
    });
    await loaded();
    await act(async () => {
      slow.resolve({ kind: 'error' });
    });
    expect(screen.getByRole('tablist')).toBeTruthy();
    expect(screen.queryByText(/No hemos podido cargar el entrenamiento/)).toBeNull();
  });

  it('si la página se desmonta con una petición pendiente, no falla ni avisa de errores', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const slow = deferred<DayOutcome>();
    days.getDay.mockReturnValue(slow.promise);
    const { unmount } = renderPage();
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => {
      slow.resolve(ok(dayOf(TODAY)));
    });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('TrainingDayPage: quitar puntuaciones', () => {
  type DayOutcome = Awaited<ReturnType<typeof dayService.getDay>>;
  type DeleteOutcome = Awaited<ReturnType<typeof dayService.removeScore>>;

  const L1 = SENTADO.levels[1]!.id;
  let DAY: TrainingDay;
  let FRESH: TrainingDay;

  beforeEach(() => {
    DAY = dayOf(TODAY);
    // Tras quitar la puntuación, el servidor sugiere el nivel intermedio.
    FRESH = {
      ...DAY,
      shifts: DAY.shifts.map((s) =>
        s.shift === 'manana'
          ? {
              ...s,
              entries: s.entries.map((e) =>
                e.exercise.id === SENTADO.id ? { ...e, log: null, suggestedLevelId: L1 } : e,
              ),
            }
          : s,
      ),
    };
    // Primera carga: el día con el registro. Cargas posteriores: el día sin él.
    let loads = 0;
    days.getDay.mockImplementation(async () => ok(++loads === 1 ? DAY : FRESH));
    days.removeScore.mockResolvedValue(ok(null));
  });

  const goManana = () => fireEvent.click(tab(/^Mañana/));
  const removeButton = (name: string) =>
    within(card(name)).getByRole('button', {
      name: `Quitar puntuación de ${name}`,
    }) as HTMLButtonElement;
  const confirmButton = (name: string) =>
    within(card(name)).getByRole('button', { name: 'Sí, quitar puntuación' });
  const quitar = async () => {
    goManana();
    fireEvent.click(removeButton('Sentado'));
    fireEvent.click(confirmButton('Sentado'));
  };
  // La operación de borrado ha terminado y la pantalla se ha repintado (el foco llega al nivel).
  const settled = () =>
    vi.waitFor(() =>
      expect(document.activeElement).toBe(
        within(card('Sentado')).getByRole('combobox', { name: /Nivel/ }),
      ),
    );
  const scoreChecked = (name: string, score: number) =>
    (within(card(name)).getByRole('radio', { name: new RegExp(`^${score} —`) }) as HTMLInputElement)
      .checked;

  it('pide confirmación y no elimina hasta confirmar; cancelar no hace nada', async () => {
    await renderLoaded();
    goManana();
    fireEvent.click(removeButton('Sentado'));
    expect(
      within(card('Sentado')).getByRole('group', { name: /¿Quitar la puntuación/ }),
    ).toBeTruthy();
    expect(days.removeScore).not.toHaveBeenCalled();
    fireEvent.click(within(card('Sentado')).getByRole('button', { name: 'Cancelar' }));
    expect(days.removeScore).not.toHaveBeenCalled();
    expect(scoreChecked('Sentado', 3)).toBe(true);
    expect(document.activeElement).toBe(removeButton('Sentado'));
  });

  it('al confirmar elimina el registro del servidor y la tarjeta queda sin puntuar', async () => {
    await renderLoaded();
    await quitar();
    await vi.waitFor(() => expect(levelSelect('Sentado').value).toBe(L1));
    expect(days.removeScore).toHaveBeenCalledTimes(1);
    // Mascota, fecha, turno y ejercicio van en la ruta; el id del registro ya no interviene.
    expect(days.removeScore).toHaveBeenCalledWith(SESSION.csrfToken, {
      petId: PET.id,
      date: TODAY,
      shift: 'manana',
      exerciseId: SENTADO.id,
    });
    // El borrado libre del Historial no se usa desde «Entrenar».
    expect(trainingLogs.deleteTrainingLog).not.toHaveBeenCalled();
    expect(within(card('Sentado')).getByText('Sin puntuar')).toBeTruthy();
    for (const score of [0, 1, 2, 3, 4]) expect(scoreChecked('Sentado', score)).toBe(false);
    expect(notesBox('Sentado').value).toBe('');
    expect(within(card('Sentado')).queryByRole('button', { name: /Quitar puntuación/ })).toBeNull();
    expect(tab(/^Mañana/).getAttribute('aria-label')).toBe('Mañana: 0 puntuados, 1 pendiente');
  });

  it('después de quitarla recarga el día y recupera el nivel sugerido por el servidor', async () => {
    days.getDay.mockResolvedValueOnce(ok(DAY)).mockResolvedValue(ok(FRESH));
    await renderLoaded();
    await quitar();
    await vi.waitFor(() => expect(levelSelect('Sentado').value).toBe(L1));
    expect(days.getDay).toHaveBeenCalledTimes(2);
    expect(days.getDay).toHaveBeenLastCalledWith(PET.id, TODAY);
    // Recuperar la sugerencia no puntúa ni crea cambios sin guardar.
    expect(scoreChecked('Sentado', 3)).toBe(false);
    expect(within(card('Sentado')).getByText('Sin puntuar')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Recargar el día' })).toBeNull();
  });

  it('un doble clic en la confirmación envía una sola petición', async () => {
    const pending = deferred<DeleteOutcome>();
    days.removeScore.mockReturnValue(pending.promise);
    await renderLoaded();
    goManana();
    fireEvent.click(removeButton('Sentado'));
    const confirm = confirmButton('Sentado');
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(days.removeScore).toHaveBeenCalledTimes(1);
    expect(removeButton('Sentado').textContent).toBe('Quitando…');
    expect(removeButton('Sentado').disabled).toBe(true);
    fireEvent.click(removeButton('Sentado'));
    expect(within(card('Sentado')).queryByRole('group', { name: /¿Quitar/ })).toBeNull();
    await act(async () => {
      pending.resolve(ok(null));
    });
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledTimes(2));
    expect(days.removeScore).toHaveBeenCalledTimes(1);
  });

  it('si falla conserva el registro y el borrador, y se puede reintentar', async () => {
    days.removeScore.mockResolvedValueOnce({ kind: 'error' });
    await renderLoaded();
    goManana();
    fireEvent.click(within(card('Sentado')).getByRole('radio', { name: /^1 —/ })); // borrador
    fireEvent.click(removeButton('Sentado'));
    fireEvent.click(confirmButton('Sentado'));
    expect(await within(card('Sentado')).findByRole('alert')).toBeTruthy();
    expect(within(card('Sentado')).getByRole('alert').textContent).toMatch(
      /No hemos podido quitar la puntuación de «Sentado».*Se conserva el registro/,
    );
    expect(scoreChecked('Sentado', 1)).toBe(true); // el borrador sigue
    expect(within(card('Sentado')).getByText('Cambios sin guardar')).toBeTruthy();
    expect(days.getDay).toHaveBeenCalledTimes(1); // sin recarga
    // Reintento.
    fireEvent.click(removeButton('Sentado'));
    fireEvent.click(confirmButton('Sentado'));
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledTimes(2));
    expect(days.removeScore).toHaveBeenCalledTimes(2);
    expect(within(card('Sentado')).queryByRole('alert')).toBeNull();
    expect(within(card('Sentado')).getByText('Sin puntuar')).toBeTruthy();
  });

  it('quitar una puntuación descarta el borrador de esa tarjeta, avisando en la confirmación', async () => {
    await renderLoaded();
    goManana();
    fireEvent.click(within(card('Sentado')).getByRole('radio', { name: /^1 —/ }));
    fireEvent.click(removeButton('Sentado'));
    expect(within(card('Sentado')).getByText(/cambios sin guardar de esta tarjeta/)).toBeTruthy();
    fireEvent.click(confirmButton('Sentado'));
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledTimes(2));
    expect(within(card('Sentado')).queryByText('Cambios sin guardar')).toBeNull();
  });

  it('401/403 al quitar: mensaje neutral, vuelve a comprobar la sesión y conserva el registro', async () => {
    days.removeScore.mockResolvedValueOnce({ kind: 'unauthenticated' });
    await renderLoaded();
    const calls = auth.fetchSession.mock.calls.length;
    await quitar();
    expect(await within(card('Sentado')).findByRole('alert')).toBeTruthy();
    expect(within(card('Sentado')).getByRole('alert').textContent).toBe(
      'No se ha podido autorizar la operación. Comprueba tu sesión o tus permisos.',
    );
    await vi.waitFor(() => expect(auth.fetchSession.mock.calls.length).toBeGreaterThan(calls));
    expect(scoreChecked('Sentado', 3)).toBe(true);
  });

  it('404 al quitar: explica que el registro o la mascota ya no están disponibles y ofrece recargar el día', async () => {
    days.removeScore.mockResolvedValueOnce({ kind: 'not_found' });
    await renderLoaded();
    await quitar();
    expect(await within(card('Sentado')).findByRole('alert')).toBeTruthy();
    expect(within(card('Sentado')).getByRole('alert').textContent).toMatch(
      /o la mascota ya no están disponibles/,
    );
    expect(screen.getByRole('button', { name: 'Recargar el día' })).toBeTruthy();
    expect(scoreChecked('Sentado', 3)).toBe(true);
  });

  it('400 de fecha al quitar: avisa de que la fecha ya no está disponible, no invita a reintentar y ofrece recargar', async () => {
    days.removeScore.mockResolvedValueOnce({
      kind: 'validation',
      fieldErrors: { date: 'La fecha no puede ser anterior a 30 días' },
    });
    await renderLoaded();
    await quitar();
    expect(await within(card('Sentado')).findByRole('alert')).toBeTruthy();
    const text = within(card('Sentado')).getByRole('alert').textContent ?? '';
    expect(text).toMatch(/fecha de «Sentado» ya no está disponible/);
    expect(text).toMatch(/30 días anteriores/);
    expect(text).toMatch(/No se ha quitado la puntuación/);
    // No es el mensaje genérico de reintento, que seguiría fallando.
    expect(text).not.toMatch(/inténtalo de nuevo/i);
    expect(screen.getByRole('button', { name: 'Recargar el día' })).toBeTruthy();
    // El registro se conserva y no se recarga el día por su cuenta.
    expect(scoreChecked('Sentado', 3)).toBe(true);
    expect(days.getDay).toHaveBeenCalledTimes(1);
    expect(days.removeScore).toHaveBeenCalledTimes(1);
  });

  it('409 SHIFT_DISABLED al quitar: avisa de que el turno se desactivó, conserva el registro y ofrece recargar', async () => {
    days.removeScore.mockResolvedValueOnce({ kind: 'conflict_code', code: 'SHIFT_DISABLED' });
    await renderLoaded();
    await quitar();
    expect(await within(card('Sentado')).findByRole('alert')).toBeTruthy();
    expect(within(card('Sentado')).getByRole('alert').textContent).toMatch(
      /turno se ha desactivado/,
    );
    expect(screen.getByRole('button', { name: 'Recargar el día' })).toBeTruthy();
    expect(scoreChecked('Sentado', 3)).toBe(true);
    // No se recarga el día por su cuenta: solo la carga inicial.
    expect(days.getDay).toHaveBeenCalledTimes(1);
  });

  it('409 EXERCISE_NOT_IN_PLAN al quitar: avisa de que el ejercicio ya no está en el plan y ofrece recargar', async () => {
    days.removeScore.mockResolvedValueOnce({ kind: 'conflict_code', code: 'EXERCISE_NOT_IN_PLAN' });
    await renderLoaded();
    await quitar();
    expect(await within(card('Sentado')).findByRole('alert')).toBeTruthy();
    expect(within(card('Sentado')).getByRole('alert').textContent).toMatch(
      /ya no está en el plan de este turno/,
    );
    expect(screen.getByRole('button', { name: 'Recargar el día' })).toBeTruthy();
    expect(scoreChecked('Sentado', 3)).toBe(true);
  });

  it('conserva los borradores de otras tarjetas y turnos al quitar y recargar', async () => {
    days.getDay.mockResolvedValueOnce(ok(DAY)).mockResolvedValue(ok(FRESH));
    await renderLoaded();
    fillCard('Quieto', QUIETO, 2, 'Borrador de tarde'); // turno de tarde
    fireEvent.click(tab(/^Casa/));
    fillCard('Sentado', SENTADO, 4); // turno de casa
    await quitar();
    await vi.waitFor(() => expect(levelSelect('Sentado').value).toBe(L1));
    expect(within(card('Sentado')).queryByText('Cambios sin guardar')).toBeNull(); // la quitada
    fireEvent.click(tab(/^Casa/));
    expect(within(card('Sentado')).getByText('Cambios sin guardar')).toBeTruthy();
    expect(scoreChecked('Sentado', 4)).toBe(true);
    fireEvent.click(tab(/^Tarde/));
    expect(notesBox('Quieto').value).toBe('Borrador de tarde');
    expect(scoreChecked('Quieto', 2)).toBe(true);
  });

  it('lo escrito mientras llega la recarga no se pierde', async () => {
    const slow = deferred<DayOutcome>();
    days.getDay.mockResolvedValueOnce(ok(DAY)).mockReturnValue(slow.promise);
    await renderLoaded();
    await quitar();
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledTimes(2));
    // La tarjeta ya está sin puntuar y editable mientras se espera la sugerencia.
    fireEvent.change(notesBox('Sentado'), { target: { value: 'Escrito durante la recarga' } });
    fireEvent.change(levelSelect('Sentado'), { target: { value: SENTADO.levels[2]!.id } });
    await act(async () => {
      slow.resolve(ok(FRESH));
    });
    expect(notesBox('Sentado').value).toBe('Escrito durante la recarga');
    expect(levelSelect('Sentado').value).toBe(SENTADO.levels[2]!.id);
    expect(within(card('Sentado')).getByText('Cambios sin guardar')).toBeTruthy();
  });

  it('si la recarga falla, la puntuación sigue quitada, se avisa y se ofrece recargar a mano', async () => {
    days.getDay.mockResolvedValueOnce(ok(DAY)).mockResolvedValueOnce({ kind: 'error' });
    await renderLoaded();
    fireEvent.click(tab(/^Tarde/));
    fillCard('Quieto', QUIETO, 2, 'Borrador');
    await quitar();
    expect(
      (await screen.findAllByText(/no se ha podido actualizar la sugerencia de nivel/)).length,
    ).toBeGreaterThan(0);
    expect(within(card('Sentado')).getByText('Sin puntuar')).toBeTruthy();
    expect(levelSelect('Sentado').value).toBe('');
    expect(liveText()).toBe(
      'La puntuación se ha quitado, pero no se ha podido actualizar la sugerencia de nivel.',
    );
    // Los borradores se conservan.
    fireEvent.click(tab(/^Tarde/));
    expect(notesBox('Quieto').value).toBe('Borrador');

    // Recarga manual posterior.
    days.getDay.mockResolvedValue(ok(FRESH));
    fireEvent.click(screen.getByRole('button', { name: 'Recargar el día' }));
    goManana();
    await vi.waitFor(() => expect(levelSelect('Sentado').value).toBe(L1));
    expect(screen.queryByRole('button', { name: 'Recargar el día' })).toBeNull();
    fireEvent.click(tab(/^Tarde/));
    expect(notesBox('Quieto').value).toBe('Borrador');
  });

  it('una recarga posterior correcta retira el aviso de sugerencia', async () => {
    days.getDay.mockResolvedValueOnce(ok(DAY)).mockResolvedValueOnce({ kind: 'error' });
    await renderLoaded();
    await quitar();
    await screen.findAllByText(/no se ha podido actualizar la sugerencia de nivel/);
    // Otra puntuación quitada en otra tarjeta: su recarga sí funciona.
    days.getDay.mockResolvedValue(ok(FRESH));
    fireEvent.click(tab(/^Casa/));
    fireEvent.click(tab(/^Mañana/));
    fireEvent.click(screen.getByRole('button', { name: 'Recargar el día' }));
    await vi.waitFor(() => expect(screen.queryByText(/sugerencia de nivel/)).toBeNull());
  });

  it('si cambia la mascota mientras se recarga, la respuesta antigua se ignora', async () => {
    const slow = deferred<DayOutcome>();
    const bruno: TrainingDay = {
      ...dayOf(TODAY),
      shifts: TRAINING_SHIFTS.map((s) =>
        shiftOf(s, [entry({ ...SENTADO, name: 'Ejercicio de Bruno' })]),
      ),
      legacyLogs: [],
    };
    let lunaCalls = 0;
    days.getDay.mockImplementation(async (petId) => {
      if (petId === OTHER.id) return ok(bruno);
      lunaCalls += 1;
      return lunaCalls === 1 ? ok(DAY) : slow.promise;
    });
    const { router } = await renderLoaded();
    await quitar();
    await vi.waitFor(() => expect(lunaCalls).toBe(2));
    await settled();
    // Sin cambios pendientes: se puede cambiar de mascota sin aviso.
    fireEvent.change(screen.getByRole('combobox', { name: 'Mascota' }), {
      target: { value: OTHER.id },
    });
    await screen.findByText('Entrenamiento de Bruno');
    await vi.waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 3 })[0]?.textContent).toBe(
        'Ejercicio de Bruno',
      ),
    );
    await act(async () => {
      slow.resolve(ok(FRESH));
    });
    expect(router.state.location.pathname).toBe(pathOf(OTHER.id, TODAY));
    expect(screen.getAllByRole('heading', { level: 3 })[0]?.textContent).toBe('Ejercicio de Bruno');
    expect(screen.queryByText('Sentado')).toBeNull();
  });

  it('si cambia la fecha mientras se recarga, la respuesta antigua se ignora', async () => {
    const slow = deferred<DayOutcome>();
    let calls = 0;
    days.getDay.mockImplementation(async (_petId, date) => {
      calls += 1;
      if (date === '2026-11-03') return ok(dayOf('2026-11-03'));
      return calls === 1 ? ok(DAY) : slow.promise;
    });
    const { router } = await renderLoaded();
    await quitar();
    await vi.waitFor(() => expect(calls).toBe(2));
    await settled();
    fireEvent.click(screen.getByRole('button', { name: /^Día anterior/ }));
    await vi.waitFor(() => expect(shownDate()).toBe('2026-11-03'));
    await loaded();
    await act(async () => {
      slow.resolve(ok(FRESH));
    });
    expect(router.state.location.pathname).toBe(pathOf(PET.id, '2026-11-03'));
    expect(shownDate()).toBe('2026-11-03');
    fireEvent.click(tab(/^Mañana/));
    // El día mostrado es el del 3 de noviembre, con su registro intacto.
    expect(within(card('Sentado')).getByText('Puntuación guardada')).toBeTruthy();
  });

  it('si se desmonta con el borrado pendiente, no recarga ni da errores', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pending = deferred<DeleteOutcome>();
    days.removeScore.mockReturnValue(pending.promise);
    const { unmount } = await renderLoaded();
    await quitar();
    unmount();
    await act(async () => {
      pending.resolve(ok(null));
    });
    expect(days.getDay).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('si se desmonta con la recarga pendiente, tampoco da errores', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const slow = deferred<DayOutcome>();
    days.getDay.mockResolvedValueOnce(ok(DAY)).mockReturnValue(slow.promise);
    const { unmount } = await renderLoaded();
    await quitar();
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledTimes(2));
    unmount();
    await act(async () => {
      slow.resolve(ok(FRESH));
    });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('un borrado en curso protege la salida con su propio aviso', async () => {
    const pending = deferred<DeleteOutcome>();
    days.removeScore.mockReturnValue(pending.promise);
    const { router } = await renderLoaded();
    await quitar();
    fireEvent.click(screen.getByRole('button', { name: /^Día anterior/ }));
    const box = await screen.findByRole('alertdialog');
    expect(within(box).getByText('Se está quitando una puntuación')).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Esperar' }));
    expect(router.state.location.pathname).toBe(pathOf(PET.id));
    await act(async () => {
      pending.resolve(ok(null));
    });
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledTimes(2));
  });
});

describe('TrainingDayPage: foco al quitar una puntuación', () => {
  const goManana = () => fireEvent.click(tab(/^Mañana/));
  const removeButton = () =>
    within(card('Sentado')).getByRole('button', { name: 'Quitar puntuación de Sentado' });
  const confirm = () =>
    within(card('Sentado')).getByRole('button', { name: 'Sí, quitar puntuación' });

  beforeEach(() => {
    days.removeScore.mockResolvedValue(ok(null));
  });

  it('al confirmar, el foco pasa a la tarjeta (nunca se pierde en el documento)', async () => {
    const pending = deferred<Awaited<ReturnType<typeof dayService.removeScore>>>();
    days.removeScore.mockReturnValue(pending.promise);
    await renderLoaded();
    goManana();
    fireEvent.click(removeButton());
    confirm().focus();
    fireEvent.click(confirm());
    const box = card('Sentado').parentElement!;
    expect(box.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(box);
    expect(document.activeElement).not.toBe(document.body);
    await act(async () => {
      pending.resolve(ok(null));
    });
  });

  it('si se quita, el foco termina en el selector de nivel de la misma tarjeta', async () => {
    await renderLoaded();
    goManana();
    fireEvent.click(removeButton());
    confirm().focus();
    fireEvent.click(confirm());
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        within(card('Sentado')).getByRole('combobox', { name: /Nivel/ }),
      ),
    );
    expect(document.contains(document.activeElement)).toBe(true);
  });

  it('si falla, el foco vuelve al botón «Quitar puntuación»', async () => {
    days.removeScore.mockResolvedValue({ kind: 'error' });
    await renderLoaded();
    goManana();
    fireEvent.click(removeButton());
    confirm().focus();
    fireEvent.click(confirm());
    await vi.waitFor(() => expect(document.activeElement).toBe(removeButton()));
  });

  it('no roba el foco si la persona ya lo ha movido a otro sitio', async () => {
    const pending = deferred<Awaited<ReturnType<typeof dayService.removeScore>>>();
    days.removeScore.mockReturnValue(pending.promise);
    await renderLoaded();
    goManana();
    fireEvent.click(removeButton());
    fireEvent.click(confirm());
    const other = tab(/^Casa/);
    other.focus();
    await act(async () => {
      pending.resolve(ok(null));
    });
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledTimes(2));
    expect(document.activeElement).toBe(other);
  });
});

describe('TrainingDayPage: quitar solo donde corresponde', () => {
  it('un turno desactivado no ofrece quitar, aunque tenga registro', async () => {
    await renderLoaded();
    fireEvent.click(tab(/^Noche/));
    expect(within(panel()).queryByRole('button', { name: /Quitar/ })).toBeNull();
    expect(days.removeScore).not.toHaveBeenCalled();
  });

  it('un ejercicio retirado con registro no ofrece quitar', async () => {
    await renderLoaded();
    fireEvent.click(tab(/^Mañana/));
    const retired = within(panel()).getByRole('region', { name: 'Ejercicios retirados del plan' });
    expect(within(retired).queryByRole('button')).toBeNull();
    // Solo la tarjeta del plan con registro ofrece quitar.
    expect(within(panel()).getAllByRole('button', { name: /^Quitar puntuación de/ })).toHaveLength(
      1,
    );
  });

  it('un ejercicio del plan sin registro no ofrece quitar', async () => {
    await renderLoaded();
    expect(within(panel()).queryByRole('button', { name: /Quitar/ })).toBeNull(); // tarde, sin registros
  });

  it('los registros sin turno no ofrecen quitar', async () => {
    await renderLoaded();
    const section = screen.getByRole('region', { name: 'Registros sin turno' });
    expect(within(section).queryByRole('button')).toBeNull();
  });
});

describe('TrainingDayPage: mensajes sin duplicar', () => {
  const alertCount = (text: RegExp) =>
    screen.getAllByText(text).filter((el) => !el.closest('[aria-live]')).length;

  it('un error de guardado se anuncia solo por la alerta de la tarjeta', async () => {
    days.scoreExercise.mockResolvedValueOnce({ kind: 'error' });
    await renderLoaded();
    fillCard('Sentado', SENTADO);
    fireEvent.click(saveButton('Sentado'));
    await within(card('Sentado')).findByRole('alert');
    expect(alertCount(/No hemos podido guardar «Sentado»/)).toBe(1);
    expect(liveText()).toBe('');
    expect(document.body.textContent?.match(/No hemos podido guardar «Sentado»/g)).toHaveLength(1);
  });

  it('un error al quitar se anuncia solo por la alerta de la tarjeta', async () => {
    days.removeScore.mockResolvedValueOnce({ kind: 'error' });
    await renderLoaded();
    fireEvent.click(tab(/^Mañana/));
    fireEvent.click(
      within(card('Sentado')).getByRole('button', { name: 'Quitar puntuación de Sentado' }),
    );
    fireEvent.click(within(card('Sentado')).getByRole('button', { name: 'Sí, quitar puntuación' }));
    await within(card('Sentado')).findByRole('alert');
    expect(liveText()).toBe('');
    expect(document.body.textContent?.match(/No hemos podido quitar la puntuación/g)).toHaveLength(
      1,
    );
  });

  it('401/403 al guardar muestra el mensaje neutral una sola vez', async () => {
    days.scoreExercise.mockResolvedValueOnce({ kind: 'unauthenticated' });
    await renderLoaded();
    fillCard('Sentado', SENTADO);
    fireEvent.click(saveButton('Sentado'));
    await within(card('Sentado')).findByRole('alert');
    expect(
      document.body.textContent?.match(/No se ha podido autorizar la operación/g),
    ).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/sesión ha caducado/);
  });

  it('sigue habiendo una única región aria-live con tarjetas, avisos y diálogo', async () => {
    days.scoreExercise.mockResolvedValueOnce({ kind: 'conflict_code', code: 'SHIFT_DISABLED' });
    await renderLoaded();
    fillCard('Sentado', SENTADO);
    fireEvent.click(saveButton('Sentado'));
    await within(card('Sentado')).findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: /^Día anterior/ }));
    await screen.findByRole('alertdialog');
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1);
  });
});

describe('TrainingDayPage: cambio de día y «Recargar el día»', () => {
  // 2026-10-05 es el límite antiguo del intervalo cuando hoy es el 4 de noviembre (12:00 en Madrid).
  const OLDEST = '2026-10-05';
  const NEXT_DAY = new Date('2026-11-05T11:00:00Z');
  const dateOutOfRange = {
    kind: 'validation',
    fieldErrors: { date: 'La fecha no puede ser anterior a 30 días' },
  } as const;

  const removeSentadoDeManana = () => {
    fireEvent.click(tab(/^Mañana/));
    fireEvent.click(
      within(card('Sentado')).getByRole('button', { name: 'Quitar puntuación de Sentado' }),
    );
    fireEvent.click(within(card('Sentado')).getByRole('button', { name: 'Sí, quitar puntuación' }));
  };

  it('tras pasar la medianoche, «Recargar el día» deja en solo lectura una fecha que ya está fuera del intervalo', async () => {
    days.removeScore.mockResolvedValueOnce(dateOutOfRange);
    const { router } = await renderLoaded(pathOf(PET.id, OLDEST));

    // Un borrador en la tarde y la puntuación guardada de la mañana.
    fireEvent.click(tab(/^Tarde/));
    fillCard('Quieto', QUIETO, 2, 'Borrador');
    vi.setSystemTime(NEXT_DAY); // pasa la medianoche con la pantalla abierta
    // La pantalla no cambia sola: sigue ofreciendo las acciones hasta que el servidor las rechaza.
    expect(saveButton('Quieto')).toBeTruthy();

    removeSentadoDeManana();
    expect(await screen.findByText(/La fecha de «Sentado» ya no está disponible/)).toBeTruthy();
    expect(screen.getByText(/Al recargar, el día pasará a ser de solo consulta/)).toBeTruthy();
    expect(days.removeScore).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Recargar el día' }));
    expect(
      (await screen.findAllByText(/Esta fecha ya no está entre hoy y los 30 días anteriores/))
        .length,
    ).toBeGreaterThan(0);

    // Ya no se ofrece nada que el servidor vaya a rechazar.
    expect(screen.queryByRole('button', { name: 'Recargar el día' })).toBeNull();
    expect(within(panel()).queryByRole('button', { name: /Quitar puntuación/ })).toBeNull();
    fireEvent.click(tab(/^Tarde/));
    expect(within(panel()).queryByRole('button', { name: /^Guardar/ })).toBeNull();
    // El borrador ya no se puede guardar, así que se descarta; el registro guardado, no.
    expect(within(card('Quieto')).getByText('Sin puntuar')).toBeTruthy();
    fireEvent.click(tab(/^Mañana/));
    expect(within(card('Sentado')).getByText('Puntuación guardada')).toBeTruthy();
    expect(within(card('Sentado')).getByText(/Bien por la mañana/)).toBeTruthy();

    // Se vuelve a pedir el mismo día, sin navegar ni redirigir.
    expect(days.getDay).toHaveBeenCalledTimes(2);
    expect(days.getDay).toHaveBeenLastCalledWith(PET.id, OLDEST);
    expect(router.state.location.pathname).toBe(pathOf(PET.id, OLDEST));
    expect(days.scoreExercise).not.toHaveBeenCalled();
    expect(days.removeScore).toHaveBeenCalledTimes(1);
  });

  it('con la fecha ya fuera del intervalo no queda ningún borrador que bloquee la navegación', async () => {
    days.removeScore.mockResolvedValueOnce(dateOutOfRange);
    const { router } = await renderLoaded(pathOf(PET.id, OLDEST));
    fireEvent.click(tab(/^Tarde/));
    fillCard('Quieto', QUIETO, 2);
    vi.setSystemTime(NEXT_DAY);
    removeSentadoDeManana();
    await screen.findByText(/La fecha de «Sentado» ya no está disponible/);
    fireEvent.click(screen.getByRole('button', { name: 'Recargar el día' }));
    await screen.findAllByText(/Esta fecha ya no está entre hoy/);

    // Ir a «hoy» (el nuevo, 5 de noviembre) ya no pregunta por cambios sin guardar.
    fireEvent.click(screen.getByRole('button', { name: 'Ir a hoy' }));
    expect(dialog()).toBeNull();
    expect(router.state.location.pathname).toBe(pathOf(PET.id, '2026-11-05'));
  });

  it('«Recargar el día» renueva los límites del navegador de fechas', async () => {
    days.removeScore.mockResolvedValueOnce({ kind: 'not_found' });
    await renderLoaded(pathOf(PET.id, TODAY));
    // Hoy es el último día: no hay «siguiente».
    expect(
      (screen.getByRole('button', { name: 'Día siguiente' }) as HTMLButtonElement).disabled,
    ).toBe(true);

    vi.setSystemTime(NEXT_DAY);
    removeSentadoDeManana();
    await screen.findByText(/o la mascota ya no están disponibles/);
    fireEvent.click(screen.getByRole('button', { name: 'Recargar el día' }));

    // Con la nueva fecha de hoy, el 4 de noviembre pasa a ser «ayer» y se puede avanzar.
    await vi.waitFor(() =>
      expect(
        (screen.getByRole('button', { name: /^Día siguiente/ }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });

  it('si la fecha sigue dentro del intervalo, la recarga conserva los borradores y deja todo editable', async () => {
    days.removeScore.mockResolvedValueOnce({ kind: 'not_found' });
    const { router } = await renderLoaded(pathOf(PET.id, TODAY));
    fireEvent.click(tab(/^Tarde/));
    fillCard('Quieto', QUIETO, 2, 'No se pierde');
    vi.setSystemTime(NEXT_DAY); // el 4 de noviembre sigue siendo editable (ayer)
    removeSentadoDeManana();
    await screen.findByText(/o la mascota ya no están disponibles/);
    fireEvent.click(screen.getByRole('button', { name: 'Recargar el día' }));
    await vi.waitFor(() =>
      expect(liveText()).toBe('Día recargado. Tus cambios sin guardar se conservan.'),
    );

    // Sin aviso de fecha, con las acciones disponibles y el borrador intacto.
    expect(screen.queryByText(/Esta fecha ya no está entre hoy/)).toBeNull();
    fireEvent.click(tab(/^Tarde/));
    expect(notesBox('Quieto').value).toBe('No se pierde');
    expect(saveButton('Quieto').disabled).toBe(false);
    fireEvent.click(tab(/^Mañana/));
    expect(
      within(card('Sentado')).getByRole('button', { name: 'Quitar puntuación de Sentado' }),
    ).toBeTruthy();
    expect(router.state.location.pathname).toBe(pathOf(PET.id, TODAY));
  });
});
