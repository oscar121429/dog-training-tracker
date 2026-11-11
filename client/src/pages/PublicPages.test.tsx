// @vitest-environment jsdom
import { TRAINING_SCORE_DESCRIPTIONS } from '@dog-training/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import * as healthService from '../services/health';
import * as petsService from '../services/pets';
import { SESSION, deferred, renderApp } from '../testing/helpers';

// Portada, marco público, inicio de sesión, registro y verificación del correo con el sistema visual
// nuevo. La lógica de autenticación se prueba en LoginPage.test.tsx, RegisterPage.test.tsx y
// VerifyEmailPage.test.tsx; aquí, la estructura, los textos y la accesibilidad de lo visual.

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/health');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const health = vi.mocked(healthService);

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'anonymous' });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [] });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const header = async () =>
  (await screen.findByRole('navigation', { name: 'Principal' })).closest('header')!;

describe('portada', () => {
  it('ya no muestra el estado técnico del servidor ni lo consulta', async () => {
    renderApp('/');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText(/Estado del servidor/)).toBeNull();
    expect(screen.queryByText(/operativo/)).toBeNull();
    expect(health.fetchHealth).not.toHaveBeenCalled();
  });

  it('explica qué es, para qué sirve, qué permite hacer y cómo empezar', async () => {
    renderApp('/');
    const h1 = await screen.findByRole('heading', { level: 1 });
    expect(h1.textContent).toMatch(/adiestramiento de tu perro/);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    // Qué permite hacer: cuatro tarjetas, solo con lo que existe.
    const features = within(screen.getByRole('region', { name: 'Qué puedes hacer' })).getAllByRole(
      'listitem',
    );
    expect(features.map((li) => within(li).getByRole('heading', { level: 3 }).textContent)).toEqual(
      ['Tus mascotas', 'Catálogo de ejercicios', 'Plan y entrenamiento', 'Historial y progreso'],
    );
    expect(screen.getByText(/hasta 30 ejercicios por mascota/)).toBeTruthy();
    expect(screen.getByText(/cuatro|casa, mañana, tarde o noche/)).toBeTruthy();
    // Cómo empezar: tres pasos numerados.
    const steps = within(screen.getByRole('region', { name: 'Cómo empezar' })).getAllByRole(
      'listitem',
    );
    expect(steps).toHaveLength(3);
    expect(within(steps[0]!).getByRole('heading', { level: 3 }).textContent).toBe('Crea tu cuenta');
  });

  it('no promete lo que no existe (fotografías, recordatorios, aplicación móvil...)', async () => {
    renderApp('/');
    await screen.findByRole('heading', { level: 1 });
    const text = document.body.textContent ?? '';
    for (const promise of [
      /foto/i,
      /recordatorio/i,
      /notificaci/i,
      /gratis/i,
      /app móvil/i,
      /premium/i,
    ]) {
      expect(text).not.toMatch(promise);
    }
  });

  it('ilustra la escala de puntuación real de 0 a 4, de la mejor a la peor, con su texto', async () => {
    renderApp('/');
    const scale = await screen.findByRole('list', { name: 'Escala de puntuación de 0 a 4' });
    const items = within(scale).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items.map((item) => item.textContent)).toEqual(
      [4, 3, 2, 1, 0].map(
        (score) =>
          `Puntuación ${score}/4${TRAINING_SCORE_DESCRIPTIONS[score as 0 | 1 | 2 | 3 | 4]}`,
      ),
    );
  });

  it('sin sesión: llamadas a la acción para registrarse y para iniciar sesión (rutas actuales)', async () => {
    renderApp('/');
    await screen.findByRole('heading', { level: 1 });
    const hero = within(screen.getByRole('region', { name: /adiestramiento de tu perro/ }));
    expect(hero.getByRole('link', { name: 'Crear cuenta' }).getAttribute('href')).toBe('/register');
    expect(hero.getByRole('link', { name: 'Iniciar sesión' }).getAttribute('href')).toBe('/login');
    const closing = within(screen.getByRole('region', { name: 'Empieza hoy con tu perro' }));
    expect(closing.getByRole('link', { name: 'Crear cuenta' }).getAttribute('href')).toBe(
      '/register',
    );
    expect(closing.getByRole('link', { name: 'Iniciar sesión' }).getAttribute('href')).toBe(
      '/login',
    );
  });

  it('con sesión: «Ir a mi panel» lleva a /app y no ofrece registrarse', async () => {
    auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
    renderApp('/');
    const hero = within(await screen.findByRole('region', { name: /adiestramiento de tu perro/ }));
    expect(hero.getByRole('link', { name: 'Ir a mi panel' }).getAttribute('href')).toBe('/app');
    expect(hero.queryByRole('link', { name: 'Crear cuenta' })).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Sigue donde lo dejaste' })).toBeTruthy();
  });

  it('una ruta pública desconocida muestra la portada', async () => {
    renderApp('/no-existe');
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
  });
});

describe('marco público', () => {
  it('sin sesión: marca enlazada a la portada, «Iniciar sesión» y «Crear cuenta»', async () => {
    renderApp('/login');
    const head = await header();
    expect(within(head).getByRole('link', { name: 'Evolución Canina' }).getAttribute('href')).toBe(
      '/',
    );
    expect(within(head).getByRole('link', { name: 'Iniciar sesión' }).getAttribute('href')).toBe(
      '/login',
    );
    expect(within(head).getByRole('link', { name: 'Crear cuenta' }).getAttribute('href')).toBe(
      '/register',
    );
    // El símbolo provisional de la marca (espacio del logotipo definitivo).
    expect(head.querySelector('[data-brand-mark]')).not.toBeNull();
  });

  it('con sesión: «Mi panel» y «Cerrar sesión» (con el flujo de siempre)', async () => {
    auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
    auth.logout.mockResolvedValue('done');
    renderApp('/');
    const head = await header();
    expect(await within(head).findByRole('link', { name: 'Mi panel' })).toBeTruthy();
    fireEvent.click(within(head).getByRole('button', { name: 'Cerrar sesión' }));
    expect(await screen.findByRole('heading', { name: 'Iniciar sesión' })).toBeTruthy();
    expect(auth.logout).toHaveBeenCalledWith(SESSION.csrfToken);
  });

  it('«Saltar al contenido» lleva al <main> y es lo primero en el orden de tabulación', async () => {
    renderApp('/login');
    await screen.findByRole('heading', { level: 1 });
    const skip = screen.getByRole('link', { name: 'Saltar al contenido' });
    expect(skip.getAttribute('href')).toBe('#contenido');
    expect(screen.getByRole('main').getAttribute('id')).toBe('contenido');
    const focusables = Array.from(document.querySelectorAll<HTMLElement>('a[href], button'));
    expect(focusables[0]).toBe(skip);
    // Visible solo al enfocarlo.
    expect(skip.className).toContain('sr-only');
    expect(skip.className).toContain('focus:not-sr-only');
  });

  it('tiene pie y el fondo cálido de la aplicación', async () => {
    renderApp('/login');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByRole('contentinfo')).toBeTruthy();
    expect(screen.getByRole('main').parentElement?.className).toContain('bg-canvas');
  });
});

describe('inicio de sesión', () => {
  it('jerarquía: un h1, descripción, campos con etiqueta y el enlace al registro', async () => {
    renderApp('/login');
    expect(await screen.findByRole('heading', { level: 1, name: 'Iniciar sesión' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByLabelText('Correo electrónico').getAttribute('autocomplete')).toBe('email');
    expect(screen.getByLabelText('Contraseña').getAttribute('autocomplete')).toBe(
      'current-password',
    );
    const footer = screen.getByText(/¿Aún no tienes cuenta\?/).closest('p')!;
    expect(within(footer).getByRole('link', { name: 'Crear cuenta' }).getAttribute('href')).toBe(
      '/register',
    );
  });

  it('la contraseña se puede mostrar y ocultar sin cambiar lo que se envía', async () => {
    auth.login.mockResolvedValue({ kind: 'invalid_credentials' });
    renderApp('/login');
    const password = (await screen.findByLabelText('Contraseña')) as HTMLInputElement;
    fireEvent.change(password, { target: { value: 'mi contraseña' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar contraseña' }));
    expect(password.type).toBe('text');
    fireEvent.change(screen.getByLabelText('Correo electrónico'), {
      target: { value: 'ana@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
    await screen.findByRole('alert');
    expect(auth.login).toHaveBeenCalledWith({
      email: 'ana@example.com',
      password: 'mi contraseña',
    });
  });

  it('estado de carga: el botón se deshabilita, anuncia aria-busy y cambia el texto', async () => {
    const pending = deferred<Awaited<ReturnType<typeof authService.login>>>();
    auth.login.mockReturnValue(pending.promise);
    renderApp('/login');
    fireEvent.change(await screen.findByLabelText('Correo electrónico'), {
      target: { value: 'ana@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Contraseña'), {
      target: { value: 'una contraseña larga' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
    const busy = (await screen.findByRole('button', { name: 'Entrando…' })) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
    // Un segundo envío con el botón deshabilitado no repite la petición.
    fireEvent.click(busy);
    expect(auth.login).toHaveBeenCalledTimes(1);
    pending.resolve({ kind: 'invalid_credentials' });
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('errores de validación: cada campo lo asocia (aria-invalid y aria-describedby)', async () => {
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: 'Iniciar sesión' }));
    const email = screen.getByLabelText('Correo electrónico');
    expect(email.getAttribute('aria-invalid')).toBe('true');
    const describedBy = email.getAttribute('aria-describedby')!;
    expect(document.getElementById(describedBy)?.textContent).toBe('El correo es obligatorio');
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('cuenta sin verificar: aviso y formulario de reenvío bajo un separador', async () => {
    auth.login.mockResolvedValue({ kind: 'email_not_verified' });
    renderApp('/login');
    fireEvent.change(await screen.findByLabelText('Correo electrónico'), {
      target: { value: 'ana@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Contraseña'), {
      target: { value: 'una contraseña larga' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
    expect(await screen.findByText(/aún no está verificada/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enviar un nuevo enlace' })).toBeTruthy();
  });
});

describe('registro', () => {
  it('jerarquía, etiquetas, ayuda de la contraseña y enlace al inicio de sesión', async () => {
    renderApp('/register');
    expect(await screen.findByRole('heading', { level: 1, name: 'Crear cuenta' })).toBeTruthy();
    expect(screen.getByLabelText('Contraseña').getAttribute('autocomplete')).toBe('new-password');
    expect(screen.getByText(/una frase larga es una buena contraseña/)).toBeTruthy();
    const footer = screen.getByText(/¿Ya tienes cuenta\?/).closest('p')!;
    expect(within(footer).getByRole('link', { name: 'Iniciar sesión' }).getAttribute('href')).toBe(
      '/login',
    );
  });

  it('estado de carga del botón mientras se crea la cuenta', async () => {
    const pending = deferred<Awaited<ReturnType<typeof authService.register>>>();
    auth.register.mockReturnValue(pending.promise);
    renderApp('/register');
    fireEvent.change(await screen.findByLabelText('Correo electrónico'), {
      target: { value: 'ana@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Contraseña'), {
      target: { value: 'una contraseña larga' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }));
    const busy = (await screen.findByRole('button', {
      name: 'Creando cuenta…',
    })) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    pending.resolve({ kind: 'created', email: 'ana@example.com', emailSent: true });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Verifica tu correo' }),
    ).toBeTruthy();
  });

  it('cuenta creada: icono de correo, aviso y enlace para iniciar sesión', async () => {
    auth.register.mockResolvedValue({ kind: 'created', email: 'ana@example.com', emailSent: true });
    renderApp('/register');
    fireEvent.change(await screen.findByLabelText('Correo electrónico'), {
      target: { value: 'ana@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Contraseña'), {
      target: { value: 'una contraseña larga' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }));
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.getByTestId('auth-icon').className).toContain('bg-brand-100');
    expect(screen.getByRole('link', { name: 'Ir a iniciar sesión' }).getAttribute('href')).toBe(
      '/login',
    );
  });

  it('cuenta creada sin correo enviado: aviso y reenvío', async () => {
    auth.register.mockResolvedValue({
      kind: 'created',
      email: 'ana@example.com',
      emailSent: false,
    });
    renderApp('/register');
    fireEvent.change(await screen.findByLabelText('Correo electrónico'), {
      target: { value: 'ana@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Contraseña'), {
      target: { value: 'una contraseña larga' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }));
    expect(await screen.findByText(/no se ha podido enviar/)).toBeTruthy();
    expect((screen.getByLabelText('Correo electrónico') as HTMLInputElement).value).toBe(
      'ana@example.com',
    );
    expect(screen.getByRole('button', { name: 'Enviar un nuevo enlace' })).toBeTruthy();
  });
});
