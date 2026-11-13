import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../icons';
import { NAV, BOTTOM_KEYS, MORE_KEYS, pathFor, type NavKey } from './navigation';

// Navegación móvil: barra inferior fija con Inicio, Entrenar (destacada), Historial, Estadísticas y «Más».
// «Más» abre una hoja con Mis mascotas, Ejercicios, la cuenta y el cierre de sesión. Los enlaces son de
// React Router (los avisos de cambios sin guardar los detienen) y el cierre de sesión usa el mismo flujo
// que en escritorio. Respeta el área segura de iOS (`env(safe-area-inset-bottom)`; requiere
// `viewport-fit=cover` en index.html).

const itemBase =
  'flex min-h-14 flex-col items-center justify-center gap-0.5 border-t-2 px-1 pt-1 pb-1.5 text-[11px] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand-700';
const itemTone = (active: boolean): string =>
  active
    ? 'border-brand-800 font-semibold text-brand-800'
    : 'border-transparent font-medium text-ink-muted hover:text-ink';

interface BottomNavProps {
  pathname: string;
  activePetId: string | null;
  email: string;
  closing: boolean;
  onSignOut: () => void;
}

const FOCUSABLE = 'a[href], button:not([disabled])';

const MoreSheet = ({
  pathname,
  email,
  closing,
  onSignOut,
  onClose,
  onLinkNavigate,
}: Pick<BottomNavProps, 'pathname' | 'email' | 'closing' | 'onSignOut'> & {
  onClose: () => void;
  // Se pulsó un enlace: se cierra sin devolver el foco al botón «Más» (la navegación, o su aviso, lo decide).
  onLinkNavigate: () => void;
}) => {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);

  // Al abrir, el foco pasa al primer elemento de la hoja.
  useEffect(() => {
    panel.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  }, []);

  // Escape cierra; Tab no sale de la hoja.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = Array.from(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-40" onKeyDown={onKeyDown}>
      <button
        type="button"
        aria-label="Cerrar menú"
        tabIndex={-1}
        className="absolute inset-0 bg-ink/40"
        onClick={onClose}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h2 id={titleId} className="text-lg font-semibold text-ink">
            Más
          </h2>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="grid size-11 place-items-center rounded-lg text-ink-muted hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <Icon name="close" />
          </button>
        </div>

        <ul className="mt-2 space-y-1">
          {MORE_KEYS.map((key: NavKey) => {
            const entry = NAV[key];
            const active = entry.isActive(pathname);
            return (
              <li key={key}>
                <Link
                  to={pathFor(key, null)}
                  aria-current={active ? 'page' : undefined}
                  onClick={onLinkNavigate}
                  className={`flex items-center gap-3 rounded-xl px-3 py-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                    active
                      ? 'bg-brand-50 font-semibold text-brand-800'
                      : 'font-medium text-ink hover:bg-canvas'
                  }`}
                >
                  <Icon name={entry.icon} />
                  {entry.label}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="mt-3 border-t border-line pt-3">
          <div className="flex items-center gap-3 px-3 py-2">
            <span
              aria-hidden="true"
              className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-100 font-semibold text-brand-900"
            >
              {email.charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="text-xs text-ink-muted">Tu cuenta</p>
              <p className="truncate text-sm font-medium text-ink">{email}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={closing}
            onClick={() => {
              onLinkNavigate();
              onSignOut();
            }}
            className="mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-base font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Icon name="logout" />
            {closing ? 'Cerrando…' : 'Cerrar sesión'}
          </button>
        </div>
      </div>
    </div>
  );
};

export const BottomNav = ({ pathname, activePetId, email, closing, onSignOut }: BottomNavProps) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  // Si se cierra sin navegar (Escape, fondo, «Cerrar»), el foco vuelve al botón «Más».
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (!moreOpen && restoreFocus.current) {
      restoreFocus.current = false;
      moreButton.current?.focus();
    }
  }, [moreOpen]);

  const moreActive = MORE_KEYS.some((key) => NAV[key].isActive(pathname));

  return (
    <>
      <nav
        aria-label="Navegación de la aplicación"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="mx-auto grid max-w-xl grid-cols-5">
          {BOTTOM_KEYS.map((key) => {
            const entry = NAV[key];
            const active = entry.isActive(pathname);
            const featured = key === 'train';
            return (
              <li key={key}>
                <Link
                  to={pathFor(key, activePetId)}
                  aria-current={active ? 'page' : undefined}
                  className={`${itemBase} ${featured ? 'border-transparent' : itemTone(active)} ${
                    featured ? `font-semibold ${active ? 'text-brand-800' : 'text-ink'}` : ''
                  }`}
                >
                  {featured ? (
                    <span
                      className={`-mt-6 grid size-12 place-items-center rounded-full bg-brand-800 text-white shadow-md ring-4 ring-surface ${
                        active ? 'outline-2 outline-offset-2 outline-brand-500' : ''
                      }`}
                    >
                      <Icon name={entry.icon} className="size-6" />
                    </span>
                  ) : (
                    <Icon name={entry.icon} />
                  )}
                  {entry.label}
                </Link>
              </li>
            );
          })}
          <li>
            <button
              ref={moreButton}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen(true)}
              className={`${itemBase} w-full ${itemTone(moreActive || moreOpen)}`}
            >
              <Icon name="more" />
              Más
            </button>
          </li>
        </ul>
      </nav>

      {moreOpen && (
        <MoreSheet
          pathname={pathname}
          email={email}
          closing={closing}
          onSignOut={onSignOut}
          onClose={() => {
            restoreFocus.current = true;
            setMoreOpen(false);
          }}
          onLinkNavigate={() => setMoreOpen(false)}
        />
      )}
    </>
  );
};
