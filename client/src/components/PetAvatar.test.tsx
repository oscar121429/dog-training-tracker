// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PetAvatar, initialOf } from './PetAvatar';

afterEach(cleanup);

describe('PetAvatar', () => {
  it('sin fotografía muestra la huella (decorativa) por defecto', () => {
    const { container } = render(<PetAvatar name="Luna" />);
    expect(container.querySelector('img')).toBeNull();
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
  });

  it('con fallback="initial" muestra la inicial en mayúscula', () => {
    const { container } = render(<PetAvatar name="luna" fallback="initial" />);
    expect(container.textContent).toBe('L');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('la inicial respeta acentos y emojis, y sin nombre vuelve a la huella', () => {
    expect(initialOf('  álex')).toBe('Á');
    expect(initialOf('🐶 Rex')).toBe('🐶');
    expect(initialOf('   ')).toBe('');
    const { container } = render(<PetAvatar name="  " fallback="initial" />);
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('con photoUrl muestra la imagen, decorativa por defecto', () => {
    const { container } = render(<PetAvatar name="Luna" photoUrl="/fotos/luna.jpg" />);
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe('/fotos/luna.jpg');
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('loading')).toBe('lazy');
    expect(img?.className).toContain('object-cover');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('alt se aplica a la fotografía cuando el avatar va solo', () => {
    render(<PetAvatar name="Luna" photoUrl="/fotos/luna.jpg" alt="Luna, border collie" />);
    expect(screen.getByRole('img', { name: 'Luna, border collie' })).toBeTruthy();
  });

  it.each([null, undefined, ''])('photoUrl %j equivale a no tener fotografía', (photoUrl) => {
    const { container } = render(<PetAvatar name="Luna" photoUrl={photoUrl} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('si la imagen falla al cargar vuelve al icono, y una URL nueva se vuelve a intentar', () => {
    const { container, rerender } = render(<PetAvatar name="Luna" photoUrl="/rota.jpg" />);
    fireEvent.error(container.querySelector('img') as HTMLImageElement);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
    rerender(<PetAvatar name="Luna" photoUrl="/nueva.jpg" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/nueva.jpg');
  });

  it.each([
    ['sm', 'size-8'],
    ['md', 'size-12'],
    ['lg', 'size-16'],
    ['xl', 'size-24'],
  ] as const)('tamaño %s', (size, cls) => {
    const { container } = render(<PetAvatar name="Luna" size={size} />);
    expect(container.firstElementChild?.className).toContain(cls);
  });

  it('usa los tokens de marca sin fotografía y admite className', () => {
    const { container } = render(<PetAvatar name="Luna" className="ring-2" />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('bg-brand-50');
    expect(root.className).toContain('text-brand-700');
    expect(root.className).toContain('ring-2');
  });

  describe('estados de la fotografía', () => {
    it('mientras carga: marcador animado y la imagen aún oculta; al cargar, visible', () => {
      const { container } = render(<PetAvatar name="Luna" photoUrl="/api/pets/1/photo?v=1" />);
      const root = container.firstElementChild as HTMLElement;
      const img = container.querySelector('img') as HTMLImageElement;
      expect(root.getAttribute('data-photo')).toBe('loading');
      expect(root.className).toContain('animate-pulse');
      expect(img.className).toContain('opacity-0');
      fireEvent.load(img);
      expect(root.getAttribute('data-photo')).toBe('loaded');
      expect(root.className).not.toContain('animate-pulse');
      expect(img.className).toContain('opacity-100');
    });

    it('la animación respeta prefers-reduced-motion', () => {
      const { container } = render(<PetAvatar name="Luna" photoUrl="/f.jpg" />);
      expect((container.firstElementChild as HTMLElement).className).toContain(
        'motion-reduce:animate-none',
      );
    });

    it('si falla la carga vuelve al avatar predeterminado (inicial o huella), sin marcador', () => {
      const { container } = render(
        <PetAvatar name="Luna" photoUrl="/rota.jpg" fallback="initial" />,
      );
      fireEvent.error(container.querySelector('img') as HTMLImageElement);
      expect(container.querySelector('img')).toBeNull();
      expect(container.textContent).toBe('L');
      expect((container.firstElementChild as HTMLElement).getAttribute('data-photo')).toBeNull();
    });

    it('una fotografía nueva (URL con otra versión) vuelve a mostrar el estado de carga', () => {
      const { container, rerender } = render(<PetAvatar name="Luna" photoUrl="/f?v=1" />);
      fireEvent.load(container.querySelector('img') as HTMLImageElement);
      rerender(<PetAvatar name="Luna" photoUrl="/f?v=2" />);
      expect((container.firstElementChild as HTMLElement).getAttribute('data-photo')).toBe(
        'loading',
      );
      expect(container.querySelector('img')?.getAttribute('src')).toBe('/f?v=2');
    });

    it('al quitar la fotografía (photoUrl null) vuelve al avatar predeterminado', () => {
      const { container, rerender } = render(<PetAvatar name="Luna" photoUrl="/f?v=1" />);
      rerender(<PetAvatar name="Luna" photoUrl={null} />);
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('svg')).not.toBeNull();
    });
  });
});
