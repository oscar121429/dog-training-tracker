// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import * as petsService from '../services/pets';
import { PRIVATE_TEXT, SESSION, renderApp } from '../testing/helpers';

vi.mock('../services/auth');
vi.mock('../services/pets');
const service = vi.mocked(authService);
const pets = vi.mocked(petsService);

beforeEach(() => {
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
  service.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('Cerrar sesión', () => {
  it('conserva el estado autenticado si el servidor no confirma el cierre', async () => {
    service.logout.mockResolvedValue('error');
    renderApp('/app');
    await screen.findByText(PRIVATE_TEXT);

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /No hemos podido cerrar la sesión/,
    );
    expect(screen.getByText(PRIVATE_TEXT)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeTruthy();
    expect(service.logout).toHaveBeenCalledWith(SESSION.csrfToken);
  });

  it('si el servidor lo confirma, vuelve a /login sin contenido privado', async () => {
    service.logout.mockResolvedValue('done');
    renderApp('/app');
    await screen.findByText(PRIVATE_TEXT);

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));

    expect(await screen.findByRole('heading', { name: 'Iniciar sesión' })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(PRIVATE_TEXT)).toBeNull());
    expect(screen.queryByRole('button', { name: 'Cerrar sesión' })).toBeNull();
    expect(service.fetchSession).toHaveBeenCalledTimes(1);
  });
});
