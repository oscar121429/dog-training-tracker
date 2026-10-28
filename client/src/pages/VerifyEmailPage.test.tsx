// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../testing/helpers';

// Aquí se usa el servicio real y se simula solo `fetch`, para comprobar qué peticiones se hacen.
const TOKEN = 'A'.repeat(43);

const jsonResponse = (status: number, body?: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

let verifyResponse: Response;
let fetchMock: ReturnType<typeof vi.fn>;

const calls = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    url: String(url),
    method: (init as RequestInit | undefined)?.method ?? 'GET',
    body: (init as RequestInit | undefined)?.body as string | undefined,
  }));
const verifyCalls = () => calls().filter((call) => call.url === '/api/auth/verify-email');

beforeEach(() => {
  fetchMock = vi.fn(async (url: string) =>
    url === '/api/auth/session'
      ? jsonResponse(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } })
      : verifyResponse,
  );
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState(null, '', `/verify-email#token=${TOKEN}`);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const openAndConfirm = async () => {
  renderApp('/verify-email');
  fireEvent.click(await screen.findByRole('button', { name: 'Confirmar mi correo electrónico' }));
};

describe('VerifyEmailPage', () => {
  it('no consume el token al abrir la página; solo lo hace el botón, con un POST', async () => {
    verifyResponse = jsonResponse(200, { verified: true });
    renderApp('/verify-email');

    await screen.findByRole('button', { name: 'Confirmar mi correo electrónico' });
    expect(verifyCalls()).toHaveLength(0);
    // El token desaparece de la barra de direcciones.
    expect(window.location.hash).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar mi correo electrónico' }));
    expect(await screen.findByRole('heading', { name: '¡Correo verificado!' })).toBeTruthy();

    expect(verifyCalls()).toEqual([
      { url: '/api/auth/verify-email', method: 'POST', body: JSON.stringify({ token: TOKEN }) },
    ]);
    expect(
      screen
        .getAllByRole('link', { name: 'Iniciar sesión' })
        .every((link) => link.getAttribute('href') === '/login'),
    ).toBe(true);
  });

  it('un token inválido o caducado muestra "Enlace no válido" y el reenvío', async () => {
    verifyResponse = jsonResponse(400, {
      error: { code: 'INVALID_VERIFICATION_TOKEN', message: 'x' },
    });
    await openAndConfirm();

    expect(await screen.findByRole('heading', { name: 'Enlace no válido' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enviar un nuevo enlace' })).toBeTruthy();
  });

  it('un error del servidor permite reintentar con el mismo enlace', async () => {
    verifyResponse = jsonResponse(500, { error: { code: 'INTERNAL_ERROR', message: 'x' } });
    await openAndConfirm();

    expect(
      await screen.findByRole('heading', { name: 'No hemos podido verificar tu correo' }),
    ).toBeTruthy();

    verifyResponse = jsonResponse(200, { verified: true });
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { name: '¡Correo verificado!' })).toBeTruthy();
    expect(verifyCalls()).toHaveLength(2);
  });

  it('un fallo de red se trata como error recuperable', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/auth/session') return jsonResponse(401);
      throw new TypeError('sin red');
    });
    await openAndConfirm();

    expect(
      await screen.findByRole('heading', { name: 'No hemos podido verificar tu correo' }),
    ).toBeTruthy();
  });

  it('sin token en la URL muestra "Enlace no válido" sin llamar a la API de verificación', async () => {
    window.history.replaceState(null, '', '/verify-email');
    renderApp('/verify-email');

    expect(await screen.findByRole('heading', { name: 'Enlace no válido' })).toBeTruthy();
    expect(verifyCalls()).toHaveLength(0);
  });
});
