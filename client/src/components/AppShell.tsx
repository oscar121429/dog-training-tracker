import { useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useSignOut } from '../auth/useSignOut';
import { DESKTOP_QUERY, useMediaQuery } from '../lib/useMediaQuery';
import { UnsavedChangesProvider } from '../lib/unsavedChanges';
import { ActivePetProvider, useActivePet } from '../pets/ActivePet';
import { Icon } from './icons';
import { BottomNav } from './shell/BottomNav';
import { PetSwitcher } from './shell/PetSwitcher';
import { BrandMark } from './BrandLogo';
import { Sidebar } from './shell/Sidebar';

// Marco de la zona privada. Solo se monta dentro de RequireAuth.
//  - Escritorio (≥ 768 px): barra lateral verde oscuro con la navegación, la cuenta y el cierre de sesión, y
//    una cabecera con la mascota activa y la fecha.
//  - Móvil: cabecera compacta (marca, mascota activa y fecha corta) y barra inferior fija
//    (components/shell/BottomNav.tsx). Se monta UNA sola navegación según el ancho, no las dos.
// La navegación son enlaces de React Router: los avisos de cambios sin guardar del editor del plan y de
// «Entrenar» (useBlocker) los detienen igual en escritorio y en móvil, y el cierre de sesión consulta
// antes el mismo registro (useSignOut).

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

// «mié, 11 nov»: cabe en una pantalla de 320 px junto al selector de mascota.
export const formatTodayShort = (date: Date): string =>
  new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })
    .format(date)
    .replace(/\./g, '');

const AppFrame = () => {
  const { state } = useAuth();
  const { closing, failed, run } = useSignOut();
  const { pathname } = useLocation();
  const { activePet } = useActivePet();
  const desktop = useMediaQuery(DESKTOP_QUERY, true);
  const [now] = useState(() => new Date());

  const email = state.status === 'authenticated' ? state.session.user.email : '';
  const navProps = {
    pathname,
    activePetId: activePet?.id ?? null,
    email,
    closing,
    onSignOut: () => void run(),
  };

  return (
    <div className="min-h-screen bg-canvas text-ink md:flex">
      {desktop && <Sidebar {...navProps} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-line bg-surface">
          <div className="flex items-center gap-3 px-4 py-3 sm:px-6">
            {!desktop && (
              <Link
                to="/app"
                aria-label="Evolución Canina, ir al inicio"
                className="grid size-11 shrink-0 place-items-center rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                <BrandMark />
              </Link>
            )}
            <PetSwitcher />
            <p className="ml-auto flex shrink-0 items-center gap-1.5 text-sm text-ink-muted">
              <Icon name="calendar" className="size-4 max-sm:hidden" />
              <time dateTime={now.toISOString()}>
                <span className="sm:hidden">{formatTodayShort(now)}</span>
                <span className="max-sm:hidden">{formatToday(now)}</span>
              </time>
            </p>
          </div>
          {failed && (
            <p role="alert" className="bg-red-50 px-4 py-2 text-center text-sm text-red-900">
              No hemos podido cerrar la sesión. Inténtalo de nuevo.
            </p>
          )}
        </header>
        <main
          className={`flex-1 px-4 py-6 sm:px-6 sm:py-8 ${
            desktop ? '' : 'pb-[calc(6rem+env(safe-area-inset-bottom))]'
          }`}
        >
          <div className="mx-auto max-w-5xl">
            <Outlet />
          </div>
        </main>
      </div>

      {!desktop && <BottomNav {...navProps} />}
    </div>
  );
};

// Los proveedores envuelven el marco entero: la cabecera (cerrar sesión) y la página (Outlet) comparten el
// registro de cambios sin guardar y la mascota activa.
export const AppShell = () => (
  <UnsavedChangesProvider>
    <ActivePetProvider>
      <AppFrame />
    </ActivePetProvider>
  </UnsavedChangesProvider>
);
