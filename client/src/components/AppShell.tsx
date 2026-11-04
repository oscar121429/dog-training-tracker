import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useSignOut } from '../auth/useSignOut';
import { UnsavedChangesProvider } from '../lib/unsavedChanges';
import { Icon, type IconName } from './icons';
import { PendingBadge, secondaryButtonClass } from './ui';

// Marco de la zona privada: sidebar de navegación (cajón en móvil) y cabecera con saludo, fecha,
// perfil y cierre de sesión. Solo se monta dentro de RequireAuth.

type NavItem = { label: string; icon: IconName; to?: string; end?: boolean };

// Inicio, Mis mascotas, Entrenar, Ejercicios e Historial existen. El resto se muestra como pendiente (sin enlace) hasta que su fase del roadmap
// esté implementada: no se simula que funcionan.
const NAV_ITEMS: NavItem[] = [
  { label: 'Inicio', icon: 'home', to: '/app', end: true },
  { label: 'Mis mascotas', icon: 'paw', to: '/app/mascotas' },
  { label: 'Entrenar', icon: 'activity', to: '/app/entrenar' },
  { label: 'Ejercicios', icon: 'dumbbell', to: '/app/ejercicios' },
  { label: 'Historial', icon: 'clock', to: '/app/historial' },
  { label: 'Estadísticas', icon: 'chart' },
];

export const greetingFor = (hour: number): string => {
  if (hour >= 6 && hour < 13) return 'Buenos días';
  if (hour >= 13 && hour < 21) return 'Buenas tardes';
  return 'Buenas noches';
};

export const formatToday = (date: Date): string => {
  const text = new Intl.DateTimeFormat('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const itemBase =
  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700';

const SidebarNav = ({ onNavigate }: { onNavigate?: () => void }) => (
  <nav aria-label="Navegación de la aplicación">
    <ul className="space-y-1">
      {NAV_ITEMS.map((item) => (
        <li key={item.label}>
          {item.to ? (
            <NavLink
              to={item.to}
              end={item.end ?? false}
              onClick={onNavigate}
              className={({ isActive }) =>
                `${itemBase} ${
                  isActive
                    ? 'bg-emerald-50 text-emerald-900'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`
              }
            >
              <Icon name={item.icon} />
              {item.label}
            </NavLink>
          ) : (
            <span aria-disabled="true" className={`${itemBase} cursor-not-allowed text-slate-400`}>
              <Icon name={item.icon} />
              <span className="flex-1">{item.label}</span>
              <PendingBadge />
            </span>
          )}
        </li>
      ))}
    </ul>
  </nav>
);

const Brand = () => (
  <Link
    to="/app"
    className="flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900"
  >
    <span className="grid size-8 place-items-center rounded-lg bg-emerald-600 text-white">
      <Icon name="paw" className="size-5" />
    </span>
    Evolución Canina
  </Link>
);

const AppFrame = () => {
  const { state } = useAuth();
  const { closing, failed, run } = useSignOut();
  const [navOpen, setNavOpen] = useState(false);
  const [now] = useState(() => new Date());

  // El cajón móvil se cierra con Escape.
  useEffect(() => {
    if (!navOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNavOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [navOpen]);

  const email = state.status === 'authenticated' ? state.session.user.email : '';
  const initial = email.charAt(0).toUpperCase();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 md:flex">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white p-4 md:flex">
        <div className="px-1 py-2">
          <Brand />
        </div>
        <div className="mt-6">
          <SidebarNav />
        </div>
      </aside>

      {navOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label="Cerrar menú"
            className="absolute inset-0 bg-slate-900/40"
            onClick={() => setNavOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col bg-white p-4 shadow-xl">
            <div className="flex items-center justify-between px-1 py-2">
              <Brand />
              <button
                type="button"
                aria-label="Cerrar menú"
                className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
                onClick={() => setNavOpen(false)}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="mt-6">
              <SidebarNav onNavigate={() => setNavOpen(false)} />
            </div>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-slate-200 bg-white">
          <div className="flex items-center gap-3 px-4 py-3 sm:px-6">
            <button
              type="button"
              aria-label="Abrir menú"
              aria-expanded={navOpen}
              className="rounded-lg p-2 text-slate-700 hover:bg-slate-100 md:hidden"
              onClick={() => setNavOpen(true)}
            >
              <Icon name="menu" />
            </button>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{greetingFor(now.getHours())}</p>
              <p className="flex items-center gap-1.5 truncate text-sm text-slate-600">
                <Icon name="calendar" className="size-4 shrink-0" />
                <time dateTime={now.toISOString()}>{formatToday(now)}</time>
              </p>
            </div>
            <button
              type="button"
              disabled
              aria-label="Mi perfil (próximamente)"
              title="Tu perfil estará disponible próximamente"
              className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-200 py-1 pr-3 pl-1 text-sm text-slate-700 disabled:cursor-not-allowed"
            >
              <span
                aria-hidden="true"
                className="grid size-8 shrink-0 place-items-center rounded-md bg-emerald-100 font-semibold text-emerald-800"
              >
                {initial}
              </span>
              <span className="hidden max-w-48 truncate lg:inline">{email}</span>
            </button>
            <button
              type="button"
              onClick={() => void run()}
              disabled={closing}
              className={`${secondaryButtonClass} gap-2 px-3 py-2 text-sm`}
            >
              <Icon name="logout" className="size-4" />
              <span className="max-sm:sr-only">{closing ? 'Cerrando…' : 'Cerrar sesión'}</span>
            </button>
          </div>
          {failed && (
            <p role="alert" className="bg-red-50 px-4 py-2 text-center text-sm text-red-900">
              No hemos podido cerrar la sesión. Inténtalo de nuevo.
            </p>
          )}
        </header>
        <main className="flex-1 px-4 py-6 sm:px-6 sm:py-8">
          <div className="mx-auto max-w-5xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
};

// El proveedor envuelve el marco entero: la cabecera (cerrar sesión) y la página (Outlet) comparten el
// registro de cambios sin guardar.
export const AppShell = () => (
  <UnsavedChangesProvider>
    <AppFrame />
  </UnsavedChangesProvider>
);
