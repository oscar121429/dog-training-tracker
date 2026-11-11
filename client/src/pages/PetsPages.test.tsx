// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import * as petsService from '../services/pets';
import * as trainingLogsService from '../services/trainingLogs';
import { PET, SESSION, deferred, renderApp } from '../testing/helpers';

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const trainingLogs = vi.mocked(trainingLogsService);

const OTHER = { ...PET, id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22', name: 'Bruno', breed: null };
const DETAIL = `/app/mascotas/${PET.id}`;

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
  pets.getPet.mockResolvedValue({ kind: 'ok', data: PET });
  trainingLogs.listTrainingLogs.mockResolvedValue({
    kind: 'ok',
    data: { trainingLogs: [], nextCursor: null },
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('listado de mascotas', () => {
  it('muestra el estado de carga y después las mascotas, con enlace a su ficha', async () => {
    const pending = deferred<petsService.PetsOutcome<(typeof PET)[]>>();
    pets.listPets.mockReturnValue(pending.promise);
    renderApp('/app/mascotas');

    expect(await screen.findByText('Cargando tus mascotas…')).toBeTruthy();
    pending.resolve({ kind: 'ok', data: [PET, OTHER] });

    const list = await screen.findByRole('list', { name: 'Lista de mascotas' });
    // Cada tarjeta enlaza a la ficha desde su nombre y ofrece Entrenar y Editar.
    expect(within(list).getByRole('link', { name: /^Luna/ }).getAttribute('href')).toBe(
      `/app/mascotas/${PET.id}`,
    );
    expect(
      within(list)
        .getByRole('link', { name: /^Bruno/ })
        .getAttribute('href'),
    ).toBe(`/app/mascotas/${OTHER.id}`);
    expect(within(list).getByText('Border collie · Hembra · 12,5 kg')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Añadir mascota/ }).getAttribute('href')).toBe(
      '/app/mascotas/nueva',
    );
  });

  it('con la lista vacía muestra el estado vacío con la llamada a la acción', async () => {
    renderApp('/app/mascotas');
    expect(await screen.findByText('Todavía no has añadido ninguna mascota')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /Añadir mi primera mascota/ }).getAttribute('href'),
    ).toBe('/app/mascotas/nueva');
    expect(screen.queryByRole('list', { name: 'Lista de mascotas' })).toBeNull();
  });

  it('ante un error muestra el aviso y permite reintentar', async () => {
    // La pantalla usa la lista del marco: una sola petición, que falla.
    pets.listPets
      .mockResolvedValueOnce({ kind: 'error' })
      .mockResolvedValueOnce({ kind: 'ok', data: [PET] });
    renderApp('/app/mascotas');

    expect(await screen.findByText(/No hemos podido cargar tus mascotas/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('list', { name: 'Lista de mascotas' })).toBeTruthy();
    expect(pets.listPets).toHaveBeenCalledTimes(2); // carga + reintento
  });

  it('si el servidor responde 401 se vuelve a comprobar la sesión y se redirige a /login', async () => {
    auth.fetchSession
      .mockResolvedValueOnce({ kind: 'authenticated', session: SESSION })
      .mockResolvedValueOnce({ kind: 'anonymous' });
    pets.listPets.mockResolvedValue({ kind: 'unauthenticated' });
    renderApp('/app/mascotas');

    expect(await screen.findByRole('heading', { name: 'Iniciar sesión' })).toBeTruthy();
    expect(auth.fetchSession).toHaveBeenCalledTimes(2);
  });
});

describe('alta de mascota', () => {
  it('valida en el cliente y no llama a la API con datos inválidos', async () => {
    renderApp('/app/mascotas/nueva');
    await screen.findByLabelText('Nombre *');

    type('Peso (kg)', 'abc');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar mascota' }));

    expect(await screen.findByText('El nombre es obligatorio')).toBeTruthy();
    expect(screen.getByText('Introduce un peso válido, por ejemplo 12,5')).toBeTruthy();
    expect(pets.createPet).not.toHaveBeenCalled();

    type('Nombre *', 'Rocky');
    type('Peso (kg)', '200');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar mascota' }));
    expect(await screen.findByText('El peso no puede superar los 150 kg')).toBeTruthy();
    expect(pets.createPet).not.toHaveBeenCalled();
  });

  it('crea la mascota con el token CSRF de la sesión y abre su ficha', async () => {
    pets.createPet.mockResolvedValue({ kind: 'ok', data: PET });
    renderApp('/app/mascotas/nueva');
    await screen.findByLabelText('Nombre *');

    type('Nombre *', '  Luna ');
    type('Raza', 'Border collie');
    type('Sexo', 'hembra');
    type('Fecha de nacimiento', '2022-02-28');
    type('Peso (kg)', '12,5');
    type('Observaciones', 'Muy activa');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar mascota' }));

    expect(await screen.findByRole('heading', { name: 'Luna' })).toBeTruthy();
    expect(pets.createPet).toHaveBeenCalledTimes(1);
    const [csrf, input] = pets.createPet.mock.calls[0] ?? [];
    expect(csrf).toBe(SESSION.csrfToken);
    expect(input).toMatchObject({
      name: '  Luna ',
      breed: 'Border collie',
      sex: 'hembra',
      birthDate: '2022-02-28',
      weightKg: 12.5,
      notes: 'Muy activa',
    });
    expect(input).not.toHaveProperty('userId');
  });

  it('muestra los errores de campo que devuelve el servidor', async () => {
    pets.createPet.mockResolvedValue({
      kind: 'validation',
      fieldErrors: { name: 'El nombre es obligatorio' },
    });
    renderApp('/app/mascotas/nueva');
    await screen.findByLabelText('Nombre *');
    type('Nombre *', 'Rocky');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar mascota' }));

    expect(await screen.findByText('El nombre es obligatorio')).toBeTruthy();
    expect(screen.getByText('Revisa los campos marcados.')).toBeTruthy();
    expect(screen.getByLabelText('Nombre *').getAttribute('aria-invalid')).toBe('true');
  });

  it('avisa del límite de mascotas y de los errores generales, y permite reintentar', async () => {
    pets.createPet
      .mockResolvedValueOnce({ kind: 'limit' })
      .mockResolvedValueOnce({ kind: 'error' });
    renderApp('/app/mascotas/nueva');
    await screen.findByLabelText('Nombre *');
    type('Nombre *', 'Rocky');

    fireEvent.click(screen.getByRole('button', { name: 'Guardar mascota' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/número máximo de mascotas/);

    fireEvent.click(screen.getByRole('button', { name: 'Guardar mascota' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/No hemos podido guardar/),
    );
    expect(screen.getByLabelText('Nombre *')).toHaveProperty('value', 'Rocky');
  });
});

describe('edición de mascota', () => {
  it('carga los datos, envía los cambios con PUT y vuelve a la ficha', async () => {
    pets.updatePet.mockResolvedValue({ kind: 'ok', data: { ...PET, name: 'Luna II' } });
    renderApp(`${DETAIL}/editar`);

    expect(await screen.findByLabelText('Nombre *')).toHaveProperty('value', 'Luna');
    expect(screen.getByLabelText('Raza')).toHaveProperty('value', 'Border collie');
    expect(screen.getByLabelText('Peso (kg)')).toHaveProperty('value', '12,5');
    expect(screen.getByLabelText('Sexo')).toHaveProperty('value', 'hembra');
    expect(screen.getByLabelText('Fecha de nacimiento')).toHaveProperty('value', '2022-02-28');

    type('Nombre *', 'Luna II');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(pets.updatePet).toHaveBeenCalledTimes(1));
    const [csrf, id, input] = pets.updatePet.mock.calls[0] ?? [];
    expect([csrf, id]).toEqual([SESSION.csrfToken, PET.id]);
    expect(input).toMatchObject({ name: 'Luna II', weightKg: 12.5 });
    expect(await screen.findByRole('heading', { name: 'Luna' })).toBeTruthy();
  });

  it('una mascota inexistente o ajena muestra "no encontrada" sin formulario', async () => {
    pets.getPet.mockResolvedValue({ kind: 'not_found' });
    renderApp(`${DETAIL}/editar`);
    expect(await screen.findByText('Mascota no encontrada')).toBeTruthy();
    expect(screen.queryByLabelText('Nombre *')).toBeNull();
  });
});

describe('ficha de mascota', () => {
  it('muestra todos los datos formateados en español', async () => {
    renderApp(DETAIL);
    expect(await screen.findByRole('heading', { name: 'Luna' })).toBeTruthy();
    for (const text of [
      'Border collie',
      'Hembra',
      '28 de febrero de 2022',
      '12,5 kg',
      'Muy activa',
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.getByRole('link', { name: 'Editar' }).getAttribute('href')).toBe(
      `${DETAIL}/editar`,
    );
  });

  it('los datos no indicados se muestran como tales, sin inventar valores', async () => {
    pets.getPet.mockResolvedValue({
      kind: 'ok',
      data: { ...PET, breed: null, birthDate: null, weightKg: null, sex: null, notes: null },
    });
    renderApp(DETAIL);
    await screen.findByRole('heading', { name: 'Luna' });
    expect(screen.getAllByText('No indicado')).toHaveLength(5);
  });

  it('una mascota inexistente o ajena muestra "no encontrada"', async () => {
    pets.getPet.mockResolvedValue({ kind: 'not_found' });
    renderApp(DETAIL);
    expect(await screen.findByText('Mascota no encontrada')).toBeTruthy();
  });

  it('un error de carga permite reintentar', async () => {
    pets.getPet
      .mockResolvedValueOnce({ kind: 'error' })
      .mockResolvedValueOnce({ kind: 'ok', data: PET });
    renderApp(DETAIL);
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { name: 'Luna' })).toBeTruthy();
  });
});

describe('eliminar mascota', () => {
  const openConfirmation = async () => {
    renderApp(DETAIL);
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar mascota' }));
    return screen.findByRole('alertdialog');
  };

  it('pide confirmación y cancelar no elimina nada', async () => {
    const dialog = await openConfirmation();
    expect(within(dialog).getByText('¿Eliminar a Luna?')).toBeTruthy();
    // El aviso indica expresamente que también se elimina el historial de entrenamientos.
    expect(within(dialog).getByText(/también todo su historial de entrenamientos/)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(pets.deletePet).not.toHaveBeenCalled();
  });

  it('al confirmar elimina con el token CSRF y vuelve al listado', async () => {
    pets.deletePet.mockResolvedValue({ kind: 'ok', data: null });
    const dialog = await openConfirmation();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, eliminar' }));

    expect(await screen.findByText('Todavía no has añadido ninguna mascota')).toBeTruthy();
    expect(pets.deletePet).toHaveBeenCalledWith(SESSION.csrfToken, PET.id);
  });

  it('si el servidor falla, avisa, conserva la ficha y permite reintentar', async () => {
    pets.deletePet.mockResolvedValue({ kind: 'error' });
    const dialog = await openConfirmation();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, eliminar' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/No hemos podido eliminar/);
    expect(screen.getByRole('heading', { name: 'Luna' })).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Sí, eliminar' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});
