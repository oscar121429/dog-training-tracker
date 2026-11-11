import { Link } from 'react-router-dom';
import { BrandMark } from '../BrandLogo';
import { Icon } from '../icons';
import { NAV, SIDEBAR_KEYS, pathFor } from './navigation';

// Barra lateral de escritorio, en verde oscuro: marca arriba, navegación, y perfil y cierre de sesión
// abajo. Los enlaces son enlaces de React Router: los avisos de cambios sin guardar los detienen.

// Foco claro sobre fondo oscuro (el anillo verde de marca no se vería sobre brand-900).
const focusOnDark =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

export const Brand = () => (
  <Link
    to="/app"
    className={`flex items-center gap-3 rounded-lg text-lg font-bold tracking-tight text-white ${focusOnDark}`}
  >
    <BrandMark onDark />
    Evolución Canina
  </Link>
);

interface SidebarProps {
  pathname: string;
  activePetId: string | null;
  email: string;
  closing: boolean;
  onSignOut: () => void;
}

export const Sidebar = ({ pathname, activePetId, email, closing, onSignOut }: SidebarProps) => (
  <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col bg-brand-900 p-4 text-brand-100">
    <div className="px-1 py-2">
      <Brand />
    </div>

    <nav aria-label="Navegación de la aplicación" className="mt-8 flex-1">
      <ul className="space-y-1">
        {SIDEBAR_KEYS.map((key) => {
          const entry = NAV[key];
          const active = entry.isActive(pathname);
          return (
            <li key={key}>
              <Link
                to={pathFor(key, activePetId)}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-3 rounded-lg border-l-4 px-3 py-2.5 text-sm ${focusOnDark} ${
                  active
                    ? 'border-brand-500 bg-brand-700 font-semibold text-white'
                    : 'border-transparent font-medium text-brand-100 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon name={entry.icon} />
                {entry.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>

    <div className="border-t border-white/15 pt-4">
      <div className="flex items-center gap-3 px-1">
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-100 font-semibold text-brand-900"
        >
          {email.charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="text-xs text-brand-100/80">Tu cuenta</p>
          <p className="truncate text-sm font-medium text-white" title={email}>
            {email}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onSignOut}
        disabled={closing}
        className={`mt-3 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-brand-100 hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-60 ${focusOnDark}`}
      >
        <Icon name="logout" />
        {closing ? 'Cerrando…' : 'Cerrar sesión'}
      </button>
    </div>
  </aside>
);
