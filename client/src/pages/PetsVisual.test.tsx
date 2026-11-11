// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import * as petsService from '../services/pets';
import * as trainingLogsService from '../services/trainingLogs';
import { PET, SESSION, deferred, renderApp } from '../testing/helpers';

// Rediseño de las pantallas de mascotas (listado, ficha y formularios) con el sistema visual nuevo. La
// lógica (validación, CSRF, errores de la API) se prueba en PetsPages.test.tsx; aquí, la estructura, las
// acciones y los estados.

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const logs = vi.mocked(trainingLogsService);

const OTHER = {
  ...PET,
  id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22',
  name: 'Bruno',
  breed: null,
  sex: null,
  weightKg: null,
};
const DETAIL = `/app/mascotas/${PET.id}`;

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET, OTHER] });
  pets.getPet.mockResolvedValue({ kind: 'ok', data: PET });
  logs.listTrainingLogs.mockResolvedValue({
    kind: 'ok',
    data: { trainingLogs: [], nextCursor: null },
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const list = () => screen.findByRole('list', { name: 'Lista de mascotas' });
const cardOf = async (name: RegExp) =>
  within((await list()).querySelectorAll('li')[name.test('Luna') ? 0 : 1] as HTMLElement);

describe('listado: tarjetas', () => {
  it('cada tarjeta lleva avatar, nombre, datos y acciones claras (Entrenar, Editar, Eliminar)', async () => {
    renderApp('/app/mascotas');
    const items = (await list()).querySelectorAll('li');
    expect(items).toHaveLength(2);
    const luna = within(items[0] as HTMLElement);
    // Avatar provisional (huella) y datos principales.
    expect(items[0]?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(luna.getByText('Luna')).toBeTruthy();
    expect(luna.getByText('Border collie · Hembra · 12,5 kg')).toBeTruthy();
    expect(luna.getByRole('link', { name: 'Entrenar con Luna' }).getAttribute('href')).toBe(
      `/app/entrenar/${PET.id}`,
    );
    expect(luna.getByRole('link', { name: 'Editar Luna' }).getAttribute('href')).toBe(
      `${DETAIL}/editar`,
    );
    expect(luna.getByRole('button', { name: 'Eliminar Luna' })).toBeTruthy();
  });

  it('sin más datos muestra «Sin más datos», sin inventar nada', async () => {
    renderApp('/app/mascotas');
    const bruno = await cardOf(/Bruno/);
    expect(bruno.getByText('Sin más datos')).toBeTruthy();
  });

  it('el título de la página es un h1 y «Añadir mascota» es la acción principal visible', async () => {
    renderApp('/app/mascotas');
    await list();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const add = screen.getByRole('link', { name: /Añadir mascota/ });
    expect(add.getAttribute('href')).toBe('/app/mascotas/nueva');
    expect(add.className).toContain('bg-brand-800');
  });

  it('en móvil las tarjetas ocupan una columna y desde sm, dos', async () => {
    renderApp('/app/mascotas');
    const grid = await list();
    expect(grid.className).toContain('sm:grid-cols-2');
    expect(grid.className).not.toMatch(/(^|\s)grid-cols-2/);
  });

  it('carga: aviso para lectores de pantalla y esqueletos decorativos', async () => {
    const pending = deferred<petsService.PetsOutcome<(typeof PET)[]>>();
    pets.listPets.mockReturnValue(pending.promise);
    renderApp('/app/mascotas');
    expect((await screen.findAllByText('Cargando tus mascotas…')).length).toBeGreaterThan(0);
    // Dos tarjetas de esqueleto en la página (la cabecera de la aplicación tiene el suyo).
    expect(within(screen.getByRole('main')).getAllByTestId('skeleton')).toHaveLength(2);
    pending.resolve({ kind: 'ok', data: [PET] });
    await list();
    expect(screen.queryByTestId('skeleton')).toBeNull();
  });

  it('error: aviso y «Reintentar»', async () => {
    pets.listPets.mockResolvedValue({ kind: 'error' });
    renderApp('/app/mascotas');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
    // Sin lista no se ofrece añadir desde la cabecera (el estado de error ya lo explica).
    expect(screen.queryByRole('link', { name: /Añadir mascota/ })).toBeNull();
  });

  it('vacío: estado con icono, texto y la acción para añadir la primera', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
    renderApp('/app/mascotas');
    const region = await screen.findByRole('region', {
      name: 'Todavía no has añadido ninguna mascota',
    });
    expect(
      within(region)
        .getByRole('link', { name: /Añadir mi primera mascota/ })
        .getAttribute('href'),
    ).toBe('/app/mascotas/nueva');
    expect(region.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByRole('link', { name: 'Añadir mascota' })).toBeNull();
  });
});

describe('listado: eliminar desde la tarjeta', () => {
  it('pide confirmación en la propia tarjeta y cancelar no elimina nada', async () => {
    renderApp('/app/mascotas');
    const luna = await cardOf(/Luna/);
    fireEvent.click(luna.getByRole('button', { name: 'Eliminar Luna' }));
    const dialog = luna.getByRole('alertdialog');
    expect(within(dialog).getByText('¿Eliminar a Luna?')).toBeTruthy();
    expect(within(dialog).getByText(/también todo su historial de entrenamientos/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(pets.deletePet).not.toHaveBeenCalled();
  });

  it('al confirmar elimina con el token CSRF y recarga el listado', async () => {
    pets.deletePet.mockResolvedValue({ kind: 'ok', data: null });
    renderApp('/app/mascotas');
    const luna = await cardOf(/Luna/);
    fireEvent.click(luna.getByRole('button', { name: 'Eliminar Luna' }));
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [OTHER] });
    fireEvent.click(
      within(luna.getByRole('alertdialog')).getByRole('button', { name: 'Sí, eliminar' }),
    );
    expect(pets.deletePet).toHaveBeenCalledWith(SESSION.csrfToken, PET.id);
    await waitFor(() =>
      expect(
        screen.getByRole('list', { name: 'Lista de mascotas' }).querySelectorAll('li'),
      ).toHaveLength(1),
    );
    expect(screen.queryByRole('heading', { name: '¿Eliminar a Luna?' })).toBeNull();
  });

  it('si falla, avisa y permite reintentar sin perder la tarjeta', async () => {
    pets.deletePet.mockResolvedValue({ kind: 'error' });
    renderApp('/app/mascotas');
    const luna = await cardOf(/Luna/);
    fireEvent.click(luna.getByRole('button', { name: 'Eliminar Luna' }));
    fireEvent.click(
      within(luna.getByRole('alertdialog')).getByRole('button', { name: 'Sí, eliminar' }),
    );
    expect((await screen.findByRole('alert')).textContent).toMatch(/No hemos podido eliminar/);
    expect(
      (
        within(luna.getByRole('alertdialog')).getByRole('button', {
          name: 'Sí, eliminar',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });
});

describe('ficha', () => {
  it('cabecera con avatar, nombre (h1) y datos principales en una línea', async () => {
    renderApp(DETAIL);
    const header = within(await screen.findByRole('region', { name: 'Ficha de Luna' }));
    expect(header.getByRole('heading', { level: 1, name: 'Luna' })).toBeTruthy();
    expect(header.getByText('Border collie · Hembra · 12,5 kg')).toBeTruthy();
    expect(
      screen
        .getByRole('region', { name: 'Ficha de Luna' })
        .querySelector('svg[aria-hidden="true"]'),
    ).not.toBeNull();
  });

  it('accesos a Entrenar, plan, Historial y Estadísticas, y la acción de editar', async () => {
    renderApp(DETAIL);
    const header = within(await screen.findByRole('region', { name: 'Ficha de Luna' }));
    expect(header.getByRole('link', { name: 'Entrenar' }).getAttribute('href')).toBe(
      `/app/entrenar/${PET.id}`,
    );
    expect(header.getByRole('link', { name: 'Editar plan' }).getAttribute('href')).toBe(
      `${DETAIL}/plan`,
    );
    expect(header.getByRole('link', { name: 'Editar' }).getAttribute('href')).toBe(
      `${DETAIL}/editar`,
    );
    expect(header.getByRole('link', { name: 'Historial' }).getAttribute('href')).toBe(
      '/app/historial',
    );
    expect(header.getByRole('link', { name: 'Estadísticas' }).getAttribute('href')).toBe(
      '/app/estadisticas',
    );
  });

  it('«Estadísticas» abre las de esta mascota (la ficha la deja como activa)', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [OTHER, PET] });
    renderApp(DETAIL);
    const header = within(await screen.findByRole('region', { name: 'Ficha de Luna' }));
    await waitFor(() =>
      expect(
        (screen.getByRole('combobox', { name: 'Mascota activa' }) as HTMLSelectElement).value,
      ).toBe(PET.id),
    );
    fireEvent.click(header.getByRole('link', { name: 'Estadísticas' }));
    await screen.findByRole('heading', { level: 1, name: 'Estadísticas' });
    expect(
      (screen.getByRole('combobox', { name: 'Mascota activa' }) as HTMLSelectElement).value,
    ).toBe(PET.id);
  });

  it('muestra solo los campos que existen, con «No indicado» donde faltan', async () => {
    pets.getPet.mockResolvedValue({ kind: 'ok', data: { ...PET, birthDate: null, notes: null } });
    renderApp(DETAIL);
    const data = within(await screen.findByRole('region', { name: 'Datos de Luna' }));
    expect(data.getAllByRole('term').map((term) => term.textContent)).toEqual([
      'Raza',
      'Sexo',
      'Fecha de nacimiento',
      'Peso',
      'Observaciones',
    ]);
    expect(data.getAllByText('No indicado')).toHaveLength(2);
    expect(data.queryByText(/edad/i)).toBeNull();
  });

  it('la sección de eliminar está separada, con el aviso y la confirmación de siempre', async () => {
    renderApp(DETAIL);
    const danger = within(await screen.findByRole('region', { name: 'Eliminar mascota' }));
    fireEvent.click(danger.getByRole('button', { name: 'Eliminar mascota' }));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
  });

  it('carga con esqueleto y mascota no encontrada con su estado y un h1', async () => {
    const pending = deferred<petsService.PetsOutcome<typeof PET>>();
    pets.getPet.mockReturnValue(pending.promise);
    const { unmount } = renderApp(DETAIL);
    expect(await screen.findByText('Cargando la mascota…')).toBeTruthy();
    expect(screen.getAllByTestId('skeleton').length).toBeGreaterThan(0);
    unmount();
    pets.getPet.mockResolvedValue({ kind: 'not_found' });
    renderApp(DETAIL);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Mascota no encontrada' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver mis mascotas' }).getAttribute('href')).toBe(
      '/app/mascotas',
    );
  });

  it('en una ficha estrecha el nombre largo se parte y las acciones pasan de línea', async () => {
    pets.getPet.mockResolvedValue({
      kind: 'ok',
      data: { ...PET, name: 'Un nombre larguísimo de mascota de prueba' },
    });
    renderApp(DETAIL);
    const title = await screen.findByRole('heading', { level: 1 });
    expect(title.className).toContain('break-words');
    expect(
      within(screen.getByRole('main')).getByRole('link', { name: 'Entrenar' }).parentElement
        ?.className,
    ).toContain('flex-wrap');
  });
});

describe('formularios', () => {
  it('alta: cabecera con enlace de vuelta, nota de campos obligatorios y vista previa del avatar', async () => {
    renderApp('/app/mascotas/nueva');
    expect(await screen.findByRole('heading', { level: 1, name: 'Añadir mascota' })).toBeTruthy();
    expect(
      within(screen.getByRole('main'))
        .getByRole('link', { name: /Mis mascotas/ })
        .getAttribute('href'),
    ).toBe('/app/mascotas');
    expect(screen.getByText(/Los campos marcados con \* son obligatorios/)).toBeTruthy();
    const form = screen.getByLabelText('Nombre *').closest('form') as HTMLElement;
    // Sin nombre, huella; al escribirlo, su inicial.
    expect(form.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    fireEvent.change(screen.getByLabelText('Nombre *'), { target: { value: 'Luna' } });
    expect(form.querySelector('[aria-hidden="true"].font-semibold')?.textContent).toBe('L');
  });

  it('el botón de guardar es el principal y «Cancelar» vuelve al listado', async () => {
    renderApp('/app/mascotas/nueva');
    const save = await screen.findByRole('button', { name: 'Guardar mascota' });
    expect(save.className).toContain('bg-brand-800');
    expect(screen.getByRole('link', { name: 'Cancelar' }).getAttribute('href')).toBe(
      '/app/mascotas',
    );
  });

  it('guardando: el botón muestra el estado de carga y no se puede pulsar dos veces', async () => {
    const pending = deferred<petsService.PetsOutcome<typeof PET>>();
    pets.createPet.mockReturnValue(pending.promise);
    renderApp('/app/mascotas/nueva');
    fireEvent.change(await screen.findByLabelText('Nombre *'), { target: { value: 'Luna' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar mascota' }));
    const busy = (await screen.findByRole('button', { name: 'Guardando…' })) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(busy);
    expect(pets.createPet).toHaveBeenCalledTimes(1);
  });

  it('edición: título, vuelta a la ficha y los datos cargados', async () => {
    renderApp(`${DETAIL}/editar`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Editar mascota' })).toBeTruthy();
    expect(
      within(screen.getByRole('main'))
        .getByRole('link', { name: /Volver a la ficha/ })
        .getAttribute('href'),
    ).toBe(DETAIL);
    // El formulario aparece cuando llegan los datos de la mascota.
    expect(((await screen.findByLabelText('Nombre *')) as HTMLInputElement).value).toBe('Luna');
    expect(await screen.findByRole('button', { name: 'Guardar cambios' })).toBeTruthy();
  });

  it('edición: carga, error con «Reintentar» y mascota no encontrada', async () => {
    const pending = deferred<petsService.PetsOutcome<typeof PET>>();
    pets.getPet.mockReturnValue(pending.promise);
    const first = renderApp(`${DETAIL}/editar`);
    expect(await screen.findByText('Cargando la mascota…')).toBeTruthy();
    first.unmount();

    pets.getPet.mockResolvedValue({ kind: 'error' });
    const second = renderApp(`${DETAIL}/editar`);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
    second.unmount();

    pets.getPet.mockResolvedValue({ kind: 'not_found' });
    renderApp(`${DETAIL}/editar`);
    expect(await screen.findByText('Mascota no encontrada')).toBeTruthy();
    expect(screen.queryByLabelText('Nombre *')).toBeNull();
  });

  it('las validaciones no han cambiado: un nombre vacío se rechaza sin llamar a la API', async () => {
    renderApp('/app/mascotas/nueva');
    fireEvent.click(await screen.findByRole('button', { name: 'Guardar mascota' }));
    expect(pets.createPet).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Nombre *').getAttribute('aria-invalid')).toBe('true');
  });
});
