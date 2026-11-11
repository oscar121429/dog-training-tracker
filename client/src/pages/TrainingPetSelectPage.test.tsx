// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import * as dayService from '../services/day';
import * as petsService from '../services/pets';
import { PET, SESSION, deferred, renderApp } from '../testing/helpers';

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/day');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const days = vi.mocked(dayService);

const OTHER = { ...PET, id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22', name: 'Bruno', breed: null };

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET, OTHER] });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const heading = () => screen.findByRole('heading', { level: 1, name: 'Entrenar' });

describe('TrainingPetSelectPage', () => {
  it('muestra el estado de carga y después las mascotas con enlace a su entrenamiento', async () => {
    const pending = deferred<petsService.PetsOutcome<(typeof PET)[]>>();
    pets.listPets.mockReturnValue(pending.promise);
    renderApp('/app/entrenar');
    expect(await screen.findByText('Cargando tus mascotas…')).toBeTruthy();
    pending.resolve({ kind: 'ok', data: [PET, OTHER] });

    const list = await screen.findByRole('list', { name: 'Mascotas para entrenar' });
    const links = within(list).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      `/app/entrenar/${PET.id}`,
      `/app/entrenar/${OTHER.id}`,
    ]);
    expect(links[0]?.textContent).toContain('Entrenar con Luna');
    expect(links[1]?.textContent).toContain('Entrenar con Bruno');
    expect(screen.queryByText('Cargando tus mascotas…')).toBeNull();
  });

  it('tiene un único h1 y no pide ningún día', async () => {
    renderApp('/app/entrenar');
    await heading();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(days.getDay).not.toHaveBeenCalled();
  });

  it('con una sola mascota también se muestra la selección', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET] });
    renderApp('/app/entrenar');
    const list = await screen.findByRole('list', { name: 'Mascotas para entrenar' });
    expect(within(list).getAllByRole('link')).toHaveLength(1);
  });

  it('elegir una mascota navega a su entrenamiento de hoy', async () => {
    days.getDay.mockResolvedValue({ kind: 'not_found' });
    const { router } = renderApp('/app/entrenar');
    fireEvent.click(await screen.findByRole('link', { name: /Entrenar con Bruno/ }));
    expect(router.state.location.pathname).toBe(`/app/entrenar/${OTHER.id}`);
    await vi.waitFor(() => expect(days.getDay).toHaveBeenCalledWith(OTHER.id, expect.any(String)));
  });

  it('sin mascotas muestra un estado vacío con acceso para añadir una', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
    renderApp('/app/entrenar');
    expect(await screen.findByRole('heading', { name: 'Aún no tienes mascotas' })).toBeTruthy();
    const add = screen.getByRole('link', { name: 'Añadir mi primera mascota' });
    expect(add.getAttribute('href')).toBe('/app/mascotas/nueva');
    expect(screen.queryByRole('list', { name: 'Mascotas para entrenar' })).toBeNull();
  });

  it('un error de carga muestra un aviso y permite reintentar', async () => {
    // La lista la piden el marco (mascota activa) y la pantalla: fallan las dos.
    pets.listPets.mockResolvedValueOnce({ kind: 'error' }).mockResolvedValueOnce({ kind: 'error' });
    renderApp('/app/entrenar');
    expect(
      await screen.findByText('No hemos podido cargar tus mascotas. Inténtalo de nuevo.'),
    ).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Mascotas para entrenar' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('list', { name: 'Mascotas para entrenar' })).toBeTruthy();
    expect(pets.listPets).toHaveBeenCalledTimes(3); // marco + pantalla + reintento
  });

  it('usa el servicio de mascotas ya existente: una vez la pantalla y otra el marco (mascota activa)', async () => {
    renderApp('/app/entrenar');
    await screen.findByRole('list', { name: 'Mascotas para entrenar' });
    expect(pets.listPets).toHaveBeenCalledTimes(2);
  });
});
