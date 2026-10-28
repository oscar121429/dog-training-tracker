// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import * as petsService from '../services/pets';
import { PRIVATE_TEXT, SESSION, deferred, renderApp } from '../testing/helpers';

vi.mock('../services/auth');
vi.mock('../services/pets');
const service = vi.mocked(authService);
const pets = vi.mocked(petsService);

beforeEach(() => {
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const loginHeading = () => screen.findByRole('heading', { name: 'Iniciar sesión' });

describe('RequireAuth', () => {
  it('no muestra contenido privado mientras consulta la sesión', async () => {
    const pending = deferred<authService.SessionOutcome>();
    service.fetchSession.mockReturnValue(pending.promise);
    renderApp('/app');

    expect(screen.getByText('Comprobando tu sesión…')).toBeTruthy();
    expect(screen.queryByText(PRIVATE_TEXT)).toBeNull();

    pending.resolve({ kind: 'authenticated', session: SESSION });
    expect(await screen.findByText(PRIVATE_TEXT)).toBeTruthy();
  });

  it('sin sesión válida redirige a /login y no muestra nada privado', async () => {
    service.fetchSession.mockResolvedValue({ kind: 'anonymous' });
    renderApp('/app');

    await loginHeading();
    expect(screen.queryByText(PRIVATE_TEXT)).toBeNull();
    expect(service.fetchSession).toHaveBeenCalledTimes(1);
  });

  it('si el servidor falla muestra el error (sin contenido privado) y permite reintentar', async () => {
    service.fetchSession
      .mockResolvedValueOnce({ kind: 'error' })
      .mockResolvedValueOnce({ kind: 'authenticated', session: SESSION });
    renderApp('/app');

    expect(await screen.findByText('No hemos podido comprobar tu sesión')).toBeTruthy();
    expect(screen.queryByText(PRIVATE_TEXT)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText(PRIVATE_TEXT)).toBeTruthy();
    expect(service.fetchSession).toHaveBeenCalledTimes(2);
  });

  it('con sesión válida muestra el contenido privado con una sola consulta', async () => {
    service.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
    renderApp('/app');

    expect(await screen.findByText(PRIVATE_TEXT)).toBeTruthy();
    expect(screen.getByText(/ana@example\.com/)).toBeTruthy();
    expect(service.fetchSession).toHaveBeenCalledTimes(1);
  });

  it.each(['/login', '/register'])('%s redirige a /app si ya existe sesión', async (path) => {
    service.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
    renderApp(path);

    expect(await screen.findByText(PRIVATE_TEXT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText('Contraseña')).toBeNull());
  });

  it.each(['/login', '/register'])('%s se muestra normalmente sin sesión', async (path) => {
    service.fetchSession.mockResolvedValue({ kind: 'anonymous' });
    renderApp(path);

    expect(await screen.findByLabelText('Contraseña')).toBeTruthy();
  });
});
