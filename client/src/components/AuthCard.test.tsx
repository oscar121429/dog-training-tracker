// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthCard } from './AuthCard';
import { BrandLogo, BrandMark } from './BrandLogo';
import { PasswordField } from './PasswordField';

afterEach(cleanup);

describe('AuthCard', () => {
  it('el título es el único h1 y la descripción, el contenido y el pie se muestran', () => {
    render(
      <AuthCard
        title="Iniciar sesión"
        description="Accede a tu cuenta."
        footer={<a href="/x">Pie</a>}
      >
        <p>Contenido</p>
      </AuthCard>,
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Iniciar sesión' })).toBeTruthy();
    expect(screen.getByText('Accede a tu cuenta.')).toBeTruthy();
    expect(screen.getByText('Contenido')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Pie' })).toBeTruthy();
  });

  it('sin icono muestra el logotipo de la marca; con icono, el de estado', () => {
    const { container, rerender } = render(<AuthCard title="A">x</AuthCard>);
    expect(container.querySelector('[data-brand-mark]')).not.toBeNull();
    expect(screen.queryByTestId('auth-icon')).toBeNull();
    rerender(
      <AuthCard title="A" icon="check" tone="success">
        x
      </AuthCard>,
    );
    expect(container.querySelector('[data-brand-mark]')).toBeNull();
    const icon = screen.getByTestId('auth-icon');
    expect(icon.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(icon.className).toContain('bg-brand-100');
  });

  it.each([
    ['success', 'bg-brand-100'],
    ['danger', 'bg-red-50'],
    ['info', 'bg-brand-50'],
  ] as const)('tono %s del icono', (tone, cls) => {
    render(
      <AuthCard title="A" icon="alert" tone={tone}>
        x
      </AuthCard>,
    );
    expect(screen.getByTestId('auth-icon').className).toContain(cls);
  });

  it('es una columna estrecha con tarjeta blanca de borde suave', () => {
    const { container } = render(<AuthCard title="A">x</AuthCard>);
    expect(container.firstElementChild?.className).toContain('max-w-md');
    expect(container.querySelector('.bg-surface')?.className).toContain('rounded-2xl');
  });
});

describe('BrandLogo / BrandMark (logotipo)', () => {
  it('el símbolo es una imagen decorativa y tiene dos tamaños', () => {
    const { container, rerender } = render(<BrandMark />);
    const img = container.querySelector('img');
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('aria-hidden')).toBe('true');
    expect(img?.getAttribute('src')).toBeTruthy();
    expect(container.firstElementChild?.className).toContain('size-10');
    rerender(<BrandMark size="lg" />);
    expect(container.firstElementChild?.className).toContain('size-20');
  });

  it('nunca lleva pieza de fondo; sobre fondo oscuro usa la variante clara del logotipo', () => {
    const { container, rerender } = render(<BrandMark />);
    const lightBgSrc = container.querySelector('img')?.getAttribute('src');
    expect(container.firstElementChild?.className).not.toContain('bg-');
    rerender(<BrandMark onDark />);
    expect(container.firstElementChild?.className).not.toContain('bg-');
    expect(container.firstElementChild?.className).toContain('size-11');
    expect(container.querySelector('img')?.getAttribute('src')).not.toBe(lightBgSrc);
  });

  it('BrandLogo muestra el símbolo y el nombre de la aplicación', () => {
    const { container } = render(<BrandLogo />);
    expect(container.querySelector('[data-brand-mark]')).not.toBeNull();
    expect(screen.getByText('Evolución Canina')).toBeTruthy();
  });
});

describe('PasswordField', () => {
  it('oculta la contraseña y el botón la muestra u oculta con aria-pressed', () => {
    render(<PasswordField id="pw" label="Contraseña" defaultValue="secreta" />);
    const input = screen.getByLabelText('Contraseña') as HTMLInputElement;
    expect(input.type).toBe('password');
    const toggle = screen.getByRole('button', { name: 'Mostrar contraseña' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.getAttribute('type')).toBe('button');
    fireEvent.click(toggle);
    expect(input.type).toBe('text');
    expect(input.value).toBe('secreta');
    expect(
      screen.getByRole('button', { name: 'Ocultar contraseña' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar contraseña' }));
    expect(input.type).toBe('password');
  });

  it('conserva etiqueta, ayuda y error del campo de texto', () => {
    render(<PasswordField id="pw" label="Contraseña" hint="Mínimo 12" error="Demasiado corta" />);
    const input = screen.getByLabelText('Contraseña');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('pw-error pw-hint');
    expect(screen.getByText('Demasiado corta')).toBeTruthy();
  });

  it('el botón de mostrar no envía el formulario', () => {
    let submitted = false;
    render(
      <form onSubmit={() => (submitted = true)}>
        <PasswordField id="pw" label="Contraseña" />
      </form>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar contraseña' }));
    expect(submitted).toBe(false);
  });
});
