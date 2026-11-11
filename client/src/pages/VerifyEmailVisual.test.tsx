// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deferred, renderApp } from '../testing/helpers';

// Aspecto de la verificación del correo con el sistema visual nuevo (icono de estado, tarjeta, botones y
// reenvío). La lógica (POST explícito, token en el fragmento, reintentos) se prueba en
// VerifyEmailPage.test.tsx; aquí solo se simula `fetch`.
const TOKEN = 'A'.repeat(43);

const jsonResponse = (status: number, body?: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

let verifyResponse: Response | Promise<Response>;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/auth/session'
        ? jsonResponse(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } })
        : url === '/api/auth/verification/resend'
          ? jsonResponse(202, { status: 'accepted' })
          : verifyResponse,
    ),
  );
  window.history.replaceState(null, '', `/verify-email#token=${TOKEN}`);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const confirm = async () =>
  fireEvent.click(await screen.findByRole('button', { name: 'Confirmar mi correo electrónico' }));

describe('verificación del correo: aspecto', () => {
  it('confirmación: icono de correo, un h1 y botón de ancho completo', async () => {
    renderApp('/verify-email');
    const button = await screen.findByRole('button', { name: 'Confirmar mi correo electrónico' });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Confirma tu correo electrónico',
    );
    expect(screen.getByTestId('auth-icon').className).toContain('bg-brand-50');
    expect(button.className).toContain('w-full');
    expect(button.className).toContain('bg-brand-800');
  });

  it('mientras se confirma: el botón se deshabilita y anuncia que está ocupado', async () => {
    verifyResponse = new Promise<Response>(() => {});
    renderApp('/verify-email');
    await confirm();
    const busy = (await screen.findByRole('button', { name: 'Confirmando…' })) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
  });

  it('verificado: icono de éxito, aviso y enlace a /login como botón', async () => {
    verifyResponse = jsonResponse(200, { verified: true });
    renderApp('/verify-email');
    await confirm();
    expect(
      await screen.findByRole('heading', { level: 1, name: '¡Correo verificado!' }),
    ).toBeTruthy();
    expect(screen.getByTestId('auth-icon').className).toContain('bg-brand-100');
    expect(screen.getByRole('status').textContent).toMatch(/Tu cuenta está activa/);
    // El botón de la tarjeta (a ancho completo) lleva a /login, igual que el enlace de la cabecera.
    const button = screen
      .getAllByRole('link', { name: 'Iniciar sesión' })
      .find((link) => link.className.includes('w-full'));
    expect(button?.getAttribute('href')).toBe('/login');
  });

  it('enlace caducado o no válido: icono de error, aviso, reenvío y enlace a /login', async () => {
    verifyResponse = jsonResponse(400, {
      error: { code: 'INVALID_VERIFICATION_TOKEN', message: 'x' },
    });
    renderApp('/verify-email');
    await confirm();
    expect(await screen.findByRole('heading', { level: 1, name: 'Enlace no válido' })).toBeTruthy();
    expect(screen.getByTestId('auth-icon').className).toContain('bg-red-50');
    expect(screen.getByRole('alert').textContent).toMatch(/ha caducado/);
    expect(screen.getByLabelText('Correo electrónico')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enviar un nuevo enlace' })).toBeTruthy();
    expect(
      screen
        .getAllByRole('link', { name: 'Iniciar sesión' })
        .some((l) => l.getAttribute('href') === '/login'),
    ).toBe(true);
  });

  it('reenvío: respuesta genérica de éxito con el mismo aviso de siempre', async () => {
    verifyResponse = jsonResponse(400, {
      error: { code: 'INVALID_VERIFICATION_TOKEN', message: 'x' },
    });
    renderApp('/verify-email');
    await confirm();
    fireEvent.change(await screen.findByLabelText('Correo electrónico'), {
      target: { value: 'ana@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar un nuevo enlace' }));
    expect(await screen.findByText(/Si existe una cuenta pendiente de verificar/)).toBeTruthy();
  });

  it('el reenvío muestra su estado de carga', async () => {
    verifyResponse = jsonResponse(400, {
      error: { code: 'INVALID_VERIFICATION_TOKEN', message: 'x' },
    });
    const pending = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === '/api/auth/session'
          ? jsonResponse(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } })
          : url === '/api/auth/verification/resend'
            ? pending.promise
            : verifyResponse,
      ),
    );
    renderApp('/verify-email');
    await confirm();
    fireEvent.change(await screen.findByLabelText('Correo electrónico'), {
      target: { value: 'ana@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar un nuevo enlace' }));
    const busy = (await screen.findByRole('button', { name: 'Enviando…' })) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    pending.resolve(jsonResponse(202, { status: 'accepted' }));
    expect(await screen.findByText(/Si existe una cuenta pendiente/)).toBeTruthy();
  });

  it('error de verificación: icono de error y «Reintentar» a ancho completo', async () => {
    verifyResponse = jsonResponse(500, { error: { code: 'INTERNAL_ERROR', message: 'x' } });
    renderApp('/verify-email');
    await confirm();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'No hemos podido verificar tu correo' }),
    ).toBeTruthy();
    expect(screen.getByTestId('auth-icon').className).toContain('bg-red-50');
    expect(screen.getByRole('button', { name: 'Reintentar' }).className).toContain('w-full');
  });

  it('demasiados intentos: icono de error y aviso', async () => {
    verifyResponse = jsonResponse(429, { error: { code: 'RATE_LIMITED', message: 'x' } });
    renderApp('/verify-email');
    await confirm();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Demasiados intentos' }),
    ).toBeTruthy();
    expect(screen.getByTestId('auth-icon').className).toContain('bg-red-50');
    expect(screen.getByRole('alert').textContent).toBe('Inténtalo de nuevo más tarde.');
  });
});
