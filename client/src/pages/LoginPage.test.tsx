// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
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
  service.fetchSession.mockResolvedValue({ kind: 'anonymous' });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

const fillAndSubmit = async (email: string, password: string) => {
  fireEvent.change(await screen.findByLabelText('Correo electrónico'), {
    target: { value: email },
  });
  fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
};

describe('LoginPage', () => {
  it('muestra un error genérico con credenciales inválidas y se queda en /login', async () => {
    service.login.mockResolvedValue({ kind: 'invalid_credentials' });
    renderApp('/login');
    await fillAndSubmit('ana@example.com', 'contraseña-equivocada');

    expect((await screen.findByRole('alert')).textContent).toBe('Correo o contraseña incorrectos.');
    expect(screen.queryByText(PRIVATE_TEXT)).toBeNull();
  });

  it('con cuenta no verificada lo explica y ofrece reenviar el correo con el email rellenado', async () => {
    service.login.mockResolvedValue({ kind: 'email_not_verified' });
    renderApp('/login');
    await fillAndSubmit('ana@example.com', 'una contraseña muy larga');

    expect(await screen.findByText(/aún no está verificada/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enviar un nuevo enlace' })).toBeTruthy();
    expect(
      (
        screen.getByLabelText('Correo electrónico', {
          selector: '#resend-email',
        }) as HTMLInputElement
      ).value,
    ).toBe('ana@example.com');
    expect(screen.queryByText(PRIVATE_TEXT)).toBeNull();
  });

  it('informa del límite de intentos', async () => {
    service.login.mockResolvedValue({ kind: 'rate_limited' });
    renderApp('/login');
    await fillAndSubmit('ana@example.com', 'x');

    expect((await screen.findByRole('alert')).textContent).toMatch(/demasiados intentos/);
  });

  it('informa de un error general del servidor', async () => {
    service.login.mockResolvedValue({ kind: 'error' });
    renderApp('/login');
    await fillAndSubmit('ana@example.com', 'x');

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /No hemos podido iniciar sesión/,
    );
  });

  it('no llama al servidor con campos inválidos', async () => {
    renderApp('/login');
    await fillAndSubmit('no-es-un-correo', '');

    expect(await screen.findByText('El correo no es válido')).toBeTruthy();
    expect(screen.getByText('La contraseña es obligatoria')).toBeTruthy();
    expect(service.login).not.toHaveBeenCalled();
  });

  it('con login correcto entra en la zona privada sin guardar nada en el almacenamiento del navegador', async () => {
    service.login.mockResolvedValue({ kind: 'ok', session: SESSION });
    renderApp('/login');
    await fillAndSubmit('ana@example.com', 'una contraseña muy larga');

    expect(await screen.findByText(PRIVATE_TEXT)).toBeTruthy();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(service.login).toHaveBeenCalledWith({
      email: 'ana@example.com',
      password: 'una contraseña muy larga',
    });
  });
});
