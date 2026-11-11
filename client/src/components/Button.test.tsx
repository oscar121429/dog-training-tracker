// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, ButtonLink, buttonClasses } from './Button';
import { buttonClass, focusRingClass, secondaryButtonClass } from './ui';

afterEach(cleanup);

const classesOf = (element: HTMLElement) => element.className.split(/\s+/);

describe('buttonClasses: compatibilidad con los usos actuales', () => {
  it('primary/md y secondary/md son exactamente buttonClass y secondaryButtonClass', () => {
    expect(buttonClasses('primary', 'md')).toBe(buttonClass);
    expect(buttonClasses('secondary', 'md')).toBe(secondaryButtonClass);
    expect(buttonClasses()).toBe(buttonClass);
  });

  it('buttonClass mantiene el aspecto de la tarea anterior: verde de marca, foco único y disabled', () => {
    for (const token of [
      'bg-brand-800',
      'hover:bg-brand-700',
      'text-white',
      'px-4',
      'py-2.5',
      'rounded-lg',
      'font-semibold',
      'disabled:opacity-60',
      'disabled:cursor-not-allowed',
    ]) {
      expect(buttonClass.split(/\s+/)).toContain(token);
    }
    for (const token of focusRingClass.split(/\s+/)) {
      expect(buttonClass.split(/\s+/)).toContain(token);
      expect(secondaryButtonClass.split(/\s+/)).toContain(token);
    }
  });
});

describe('Button', () => {
  it('es un <button type="button"> por defecto (no envía formularios por accidente)', () => {
    render(<Button>Guardar</Button>);
    const button = screen.getByRole('button', { name: 'Guardar' });
    expect(button.getAttribute('type')).toBe('button');
  });

  it('admite type="submit" y pasa el resto de atributos y manejadores', () => {
    const onClick = vi.fn();
    render(
      <Button type="submit" onClick={onClick} data-extra="1">
        Enviar
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Enviar' });
    expect(button.getAttribute('type')).toBe('submit');
    expect(button.getAttribute('data-extra')).toBe('1');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['primary', ['bg-brand-800', 'text-white']],
    ['secondary', ['border', 'bg-white', 'text-slate-900']],
    ['ghost', ['bg-transparent', 'text-brand-800', 'hover:bg-brand-50']],
    ['danger', ['bg-red-700', 'hover:bg-red-800', 'text-white']],
  ] as const)('variante %s', (variant, expected) => {
    render(<Button variant={variant}>Acción</Button>);
    const classes = classesOf(screen.getByRole('button', { name: 'Acción' }));
    for (const token of expected) expect(classes).toContain(token);
    // Todas comparten forma y foco accesible.
    expect(classes).toContain('rounded-lg');
    for (const token of focusRingClass.split(/\s+/)) expect(classes).toContain(token);
  });

  it('las variantes se distinguen entre sí', () => {
    const all = (['primary', 'secondary', 'ghost', 'danger'] as const).map((v) => buttonClasses(v));
    expect(new Set(all).size).toBe(4);
  });

  it('tamaños: md por defecto y sm más compacto', () => {
    render(
      <>
        <Button>Normal</Button>
        <Button size="sm">Pequeño</Button>
      </>,
    );
    expect(classesOf(screen.getByRole('button', { name: 'Normal' }))).toContain('px-4');
    const small = classesOf(screen.getByRole('button', { name: 'Pequeño' }));
    expect(small).toContain('px-3');
    expect(small).toContain('py-1.5');
    expect(small).toContain('text-sm');
    expect(small).not.toContain('px-4');
  });

  it('disabled: no se puede pulsar', () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Guardar
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Guardar' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('loading: deshabilita, marca aria-busy y muestra el indicador sin perder el texto', () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Guardar
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Guardar' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByTestId('button-spinner')).toBeTruthy();
    // El indicador respeta prefers-reduced-motion.
    expect(screen.getByTestId('button-spinner').getAttribute('class')).toContain(
      'motion-reduce:animate-none',
    );
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('loadingLabel sustituye al texto mientras carga', () => {
    const { rerender } = render(
      <Button loading loadingLabel="Guardando…">
        Guardar
      </Button>,
    );
    expect(screen.getByRole('button', { name: 'Guardando…' })).toBeTruthy();
    rerender(<Button loadingLabel="Guardando…">Guardar</Button>);
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeTruthy();
    expect(screen.queryByTestId('button-spinner')).toBeNull();
    expect(screen.getByRole('button').getAttribute('aria-busy')).toBeNull();
  });

  it('leading: muestra el icono antes del texto', () => {
    render(<Button leading={<span data-testid="icon" />}>Añadir</Button>);
    expect(screen.getByTestId('icon')).toBeTruthy();
  });

  it('conserva una className adicional', () => {
    render(<Button className="w-full">Entrar</Button>);
    expect(classesOf(screen.getByRole('button', { name: 'Entrar' }))).toContain('w-full');
  });
});

describe('ButtonLink', () => {
  it('es un enlace con aspecto de botón', () => {
    render(
      <MemoryRouter>
        <ButtonLink to="/app/mascotas/nueva" variant="secondary" size="sm">
          Añadir
        </ButtonLink>
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Añadir' });
    expect(link.getAttribute('href')).toBe('/app/mascotas/nueva');
    expect(classesOf(link)).toContain('border');
    expect(classesOf(link)).toContain('px-3');
    for (const token of focusRingClass.split(/\s+/)) expect(classesOf(link)).toContain(token);
  });

  it('por defecto es primario y de tamaño normal', () => {
    render(
      <MemoryRouter>
        <ButtonLink to="/app">Ir</ButtonLink>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Ir' }).className).toContain(buttonClass);
  });
});

describe('Button: variante dangerOutline', () => {
  it('es el primer paso de una acción destructiva: borde y texto rojos sobre fondo claro', () => {
    render(<Button variant="dangerOutline">Eliminar</Button>);
    const classes = classesOf(screen.getByRole('button', { name: 'Eliminar' }));
    for (const token of [
      'border',
      'border-red-300',
      'bg-white',
      'text-red-700',
      'hover:bg-red-50',
    ]) {
      expect(classes).toContain(token);
    }
    for (const token of focusRingClass.split(/\s+/)) expect(classes).toContain(token);
    expect(buttonClasses('dangerOutline')).not.toBe(buttonClasses('danger'));
  });
});
