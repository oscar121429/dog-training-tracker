// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import { PRIVATE_TEXT, renderApp } from '../testing/helpers';

vi.mock('../services/auth');
const service = vi.mocked(authService);

beforeEach(() => {
  service.fetchSession.mockResolvedValue({ kind: 'anonymous' });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const fillAndSubmit = async (email: string, password: string) => {
  fireEvent.change(await screen.findByLabelText('Correo electrónico'), {
    target: { value: email },
  });
  fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }));
};

const VALID_PASSWORD = 'una contraseña muy larga';

describe('RegisterPage', () => {
  it('avisa de que hay que verificar el correo y no muestra una sesión autenticada', async () => {
    service.register.mockResolvedValue({
      kind: 'created',
      email: 'ana@example.com',
      emailSent: true,
    });
    renderApp('/register');
    await fillAndSubmit('ana@example.com', VALID_PASSWORD);

    expect(await screen.findByRole('heading', { name: 'Verifica tu correo' })).toBeTruthy();
    expect(screen.getByText(/Hemos enviado un enlace de verificación/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cerrar sesión' })).toBeNull();
    expect(screen.queryByText(PRIVATE_TEXT)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enviar un nuevo enlace' })).toBeNull();
  });

  it('con emailSent false explica que el envío no ha salido y ofrece el reenvío', async () => {
    service.register.mockResolvedValue({
      kind: 'created',
      email: 'ana@example.com',
      emailSent: false,
    });
    renderApp('/register');
    await fillAndSubmit('ana@example.com', VALID_PASSWORD);

    expect(await screen.findByText(/no se ha podido enviar/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enviar un nuevo enlace' })).toBeTruthy();
    expect((screen.getByLabelText('Correo electrónico') as HTMLInputElement).value).toBe(
      'ana@example.com',
    );
    expect(screen.queryByText(PRIVATE_TEXT)).toBeNull();
  });

  it('no confirma que el correo ya exista', async () => {
    service.register.mockResolvedValue({ kind: 'unavailable' });
    renderApp('/register');
    await fillAndSubmit('ana@example.com', VALID_PASSWORD);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/No hemos podido crear la cuenta con esos datos/);
    expect(alert.textContent).not.toMatch(/ya existe|ya está registrado|en uso/i);
  });

  it('con el registro cerrado muestra un mensaje claro y sin detalles técnicos', async () => {
    service.register.mockResolvedValue({ kind: 'registration_closed' });
    renderApp('/register');
    await fillAndSubmit('ana@example.com', VALID_PASSWORD);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('La creación de cuentas no está disponible temporalmente.');
    expect(alert.textContent).not.toMatch(/REGISTRATION|variable|entorno|403/i);
    expect(screen.queryByRole('heading', { name: 'Verifica tu correo' })).toBeNull();
  });

  it('señala una contraseña común en el campo', async () => {
    service.register.mockResolvedValue({ kind: 'password_too_common' });
    renderApp('/register');
    await fillAndSubmit('ana@example.com', VALID_PASSWORD);

    expect(await screen.findByText(/demasiado común/)).toBeTruthy();
  });

  it('no llama al servidor con una contraseña corta o un correo inválido', async () => {
    renderApp('/register');
    await fillAndSubmit('ana', 'corta');

    expect(await screen.findByText('El correo no es válido')).toBeTruthy();
    expect(screen.getByText('La contraseña debe tener al menos 12 caracteres')).toBeTruthy();
    expect(service.register).not.toHaveBeenCalled();
  });
});
