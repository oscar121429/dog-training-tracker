// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  planEditorTexts,
  trainingChangeDayTexts,
  trainingLeaveTexts,
} from '../lib/unsavedChangesTexts';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';

afterEach(cleanup);

const stay = () => screen.getByRole('button', { name: 'Seguir editando' }) as HTMLButtonElement;
const leave = () => screen.getByRole('button', { name: 'Salir sin guardar' }) as HTMLButtonElement;
const dialog = () => screen.getByRole('alertdialog');

// Página de fondo con un botón enfocado (el que abrió el diálogo) y otro elemento ya inerte.
const Page = ({
  open,
  opener = true,
  onStay = () => {},
  onLeave = () => {},
  ...texts
}: Record<string, unknown>) => (
  <>
    {opener !== false && <button type="button">Abrir</button>}
    <a href="/fuera">Enlace de fondo</a>
    {open === true && (
      <UnsavedChangesDialog
        onStay={onStay as () => void}
        onLeave={onLeave as () => void}
        {...texts}
      />
    )}
  </>
);

describe('UnsavedChangesDialog: semántica', () => {
  it('es un diálogo modal con título y descripción asociados', () => {
    render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} />);
    const panel = dialog();
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('alertdialog', { name: 'Hay cambios sin guardar' })).toBe(panel);
    const description = document.getElementById(panel.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toBe(
      'Si sales ahora, perderás los cambios que has hecho en el plan.',
    );
  });

  it('se pinta en un portal colgado de <body>, fuera del contenedor de la aplicación', () => {
    const { container } = render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} />);
    expect(container.contains(dialog())).toBe(false);
    expect(document.body.contains(dialog())).toBe(true);
  });

  it('«Seguir editando» y «Salir sin guardar» llaman a su función', () => {
    const [onStay, onLeave] = [vi.fn(), vi.fn()];
    render(<UnsavedChangesDialog onStay={onStay} onLeave={onLeave} />);
    fireEvent.click(stay());
    expect(onStay).toHaveBeenCalledTimes(1);
    expect(onLeave).not.toHaveBeenCalled();
    fireEvent.click(leave());
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});

describe('UnsavedChangesDialog: fondo inerte', () => {
  it('mientras está abierto, el resto de <body> queda inert; al cerrarse se restaura', () => {
    const { container, rerender } = render(<Page />);
    expect(container.hasAttribute('inert')).toBe(false);
    rerender(<Page open />);
    expect(container.hasAttribute('inert')).toBe(true);
    // El propio diálogo no es inerte.
    expect(dialog().closest('[inert]')).toBeNull();
    rerender(<Page />);
    expect(container.hasAttribute('inert')).toBe(false);
    expect(document.querySelectorAll('[inert]')).toHaveLength(0);
  });

  it('no quita el inert a lo que ya lo tenía antes de abrirse', () => {
    const already = document.createElement('div');
    already.setAttribute('inert', '');
    document.body.appendChild(already);
    const { unmount } = render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} />);
    unmount();
    expect(already.hasAttribute('inert')).toBe(true);
    already.remove();
  });

  it('al desmontarse no deja el portal ni ningún inert en el documento', () => {
    const { unmount } = render(<Page open />);
    unmount();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.querySelectorAll('[inert]')).toHaveLength(0);
  });
});

describe('UnsavedChangesDialog: foco', () => {
  it('el foco entra en «Seguir editando»', () => {
    render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} />);
    expect(document.activeElement).toBe(stay());
  });

  it('Tab desde el último elemento vuelve al primero y se evita el comportamiento nativo', () => {
    render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} />);
    stay().focus();
    const notPrevented = fireEvent.keyDown(stay(), { key: 'Tab' });
    expect(notPrevented).toBe(false);
    expect(document.activeElement).toBe(leave());
  });

  it('Mayús+Tab desde el primer elemento va al último', () => {
    render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} />);
    leave().focus();
    const notPrevented = fireEvent.keyDown(leave(), { key: 'Tab', shiftKey: true });
    expect(notPrevented).toBe(false);
    expect(document.activeElement).toBe(stay());
  });

  it('Tab entre los dos elementos no se intercepta (lo resuelve el navegador)', () => {
    render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} />);
    leave().focus();
    expect(fireEvent.keyDown(leave(), { key: 'Tab' })).toBe(true);
    stay().focus();
    expect(fireEvent.keyDown(stay(), { key: 'Tab', shiftKey: true })).toBe(true);
  });

  it('si el foco se ha salido del diálogo, Tab lo hace volver a entrar', () => {
    const { container } = render(<Page open />);
    (container.querySelector('button') as HTMLButtonElement).focus();
    expect(document.activeElement).not.toBe(stay());
    expect(fireEvent.keyDown(dialog(), { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(leave());
    (container.querySelector('button') as HTMLButtonElement).focus();
    expect(fireEvent.keyDown(dialog(), { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(stay());
  });

  it('otras teclas no se interceptan', () => {
    render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} />);
    expect(fireEvent.keyDown(stay(), { key: 'a' })).toBe(true);
  });

  it('al cerrarse, el foco vuelve al elemento que lo tenía al abrirse', () => {
    const { container, rerender } = render(<Page />);
    const opener = container.querySelector('button') as HTMLButtonElement;
    opener.focus();
    rerender(<Page open />);
    expect(document.activeElement).toBe(stay());
    rerender(<Page />);
    expect(document.activeElement).toBe(opener);
  });

  it('si el elemento que tenía el foco ya no está en el documento, no falla', () => {
    const { container, rerender } = render(<Page />);
    (container.querySelector('button') as HTMLButtonElement).focus();
    rerender(<Page open />);
    expect(() => rerender(<Page opener={false} />)).not.toThrow();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.querySelectorAll('[inert]')).toHaveLength(0);
  });

  it('el inert se quita ANTES de devolver el foco (un elemento inerte no admite foco)', () => {
    const { container, rerender } = render(<Page />);
    const opener = container.querySelector('button') as HTMLButtonElement;
    opener.focus();
    rerender(<Page open />);
    const focusSpy = vi.spyOn(opener, 'focus').mockImplementation(() => {
      expect(container.hasAttribute('inert')).toBe(false);
    });
    rerender(<Page />);
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });
});

describe('UnsavedChangesDialog: Escape', () => {
  it('Escape equivale a «Seguir editando»', () => {
    const [onStay, onLeave] = [vi.fn(), vi.fn()];
    render(<UnsavedChangesDialog onStay={onStay} onLeave={onLeave} />);
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    expect(onStay).toHaveBeenCalledTimes(1);
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('funciona aunque el foco no esté dentro del diálogo', () => {
    const onStay = vi.fn();
    render(<UnsavedChangesDialog onStay={onStay} onLeave={() => {}} />);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onStay).toHaveBeenCalledTimes(1);
  });

  it('usa siempre la última función recibida y deja de escuchar al cerrarse', () => {
    const [first, second] = [vi.fn(), vi.fn()];
    const { rerender } = render(<Page open onStay={first} />);
    rerender(<Page open onStay={second} />);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    rerender(<Page onStay={second} />);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('UnsavedChangesDialog: StrictMode', () => {
  it('con los efectos ejecutados dos veces, queda un único diálogo y el fondo inerte', () => {
    const { container } = render(
      <StrictMode>
        <Page open />
      </StrictMode>,
    );
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
    expect(container.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(stay());
  });

  it('al desmontarse bajo StrictMode no queda nada', () => {
    const { unmount } = render(
      <StrictMode>
        <Page open />
      </StrictMode>,
    );
    unmount();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.querySelectorAll('[inert]')).toHaveLength(0);
  });
});

describe('UnsavedChangesDialog: textos', () => {
  it('sin props usa los textos del editor del plan', () => {
    render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} />);
    expect(screen.getByRole('alertdialog', { name: 'Hay cambios sin guardar' })).toBeTruthy();
    expect(
      screen.getByText('Si sales ahora, perderás los cambios que has hecho en el plan.'),
    ).toBeTruthy();
    expect(stay().textContent).toBe('Seguir editando');
    expect(leave().textContent).toBe('Salir sin guardar');
  });

  it('los textos predeterminados coinciden con planEditorTexts', () => {
    const { unmount } = render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} />);
    const byDefault = dialog().textContent;
    unmount();
    render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} {...planEditorTexts} />);
    expect(dialog().textContent).toBe(byDefault);
  });

  it('cambiar de día en «Entrenar»', () => {
    render(
      <UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} {...trainingChangeDayTexts} />,
    );
    const panel = dialog();
    expect(panel.getAttribute('aria-labelledby')).toBeTruthy();
    expect(screen.getByText(/Si cambias de día ahora/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Seguir en este día' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cambiar de día sin guardar' })).toBeTruthy();
    expect(screen.queryByText(/en el plan/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Seguir editando' })).toBeNull();
  });

  it('abandonar «Entrenar»', () => {
    render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} {...trainingLeaveTexts} />);
    expect(screen.getByText(/Si sales de Entrenar ahora/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Seguir entrenando' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Salir sin guardar' })).toBeTruthy();
  });

  it('se puede personalizar solo una parte; el resto conserva el valor predeterminado', () => {
    render(<UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} title="Otro título" />);
    expect(screen.getByRole('alertdialog', { name: 'Otro título' })).toBeTruthy();
    expect(stay().textContent).toBe('Seguir editando');
    expect(screen.getByText(/en el plan/)).toBeTruthy();
  });

  it('un valor undefined equivale a no pasarlo', () => {
    render(
      <UnsavedChangesDialog
        onStay={() => {}}
        onLeave={() => {}}
        title={undefined}
        stayLabel={undefined}
      />,
    );
    expect(screen.getByRole('alertdialog', { name: 'Hay cambios sin guardar' })).toBeTruthy();
    expect(stay().textContent).toBe('Seguir editando');
  });

  it('el título y la descripción personalizados quedan asociados al diálogo', () => {
    render(
      <UnsavedChangesDialog onStay={() => {}} onLeave={() => {}} {...trainingChangeDayTexts} />,
    );
    const panel = dialog();
    const description = document.getElementById(panel.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toBe(trainingChangeDayTexts.description);
  });

  it.each([
    ['plan', planEditorTexts, 'Seguir editando', 'Salir sin guardar'],
    ['cambio de día', trainingChangeDayTexts, 'Seguir en este día', 'Cambiar de día sin guardar'],
    ['salir de Entrenar', trainingLeaveTexts, 'Seguir entrenando', 'Salir sin guardar'],
  ])(
    '%s: confirmar, cancelar, foco y Escape siguen funcionando',
    (_name, texts, stayText, leaveText) => {
      const [onStay, onLeave] = [vi.fn(), vi.fn()];
      const { unmount } = render(<Page open onStay={onStay} onLeave={onLeave} {...texts} />);
      // El foco entra en la opción segura, cualquiera que sea su texto.
      expect(document.activeElement).toBe(screen.getByRole('button', { name: stayText }));
      fireEvent.click(screen.getByRole('button', { name: stayText }));
      expect(onStay).toHaveBeenCalledTimes(1);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(onStay).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByRole('button', { name: leaveText }));
      expect(onLeave).toHaveBeenCalledTimes(1);
      unmount();
    },
  );

  it('con textos personalizados sigue bloqueando el fondo con inert y lo restaura', () => {
    const { container, rerender } = render(<Page />);
    rerender(<Page open {...trainingLeaveTexts} />);
    expect(container.hasAttribute('inert')).toBe(true);
    rerender(<Page />);
    expect(container.hasAttribute('inert')).toBe(false);
  });
});
