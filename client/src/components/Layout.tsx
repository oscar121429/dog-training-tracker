import { Link, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useSignOut } from '../auth/useSignOut';
import { BrandLogo } from './BrandLogo';
import { Button, ButtonLink } from './Button';
import { focusRingClass } from './ui';

// Marco de las páginas públicas (portada, inicio de sesión, registro y verificación del correo): cabecera
// con la marca (el logotipo, en BrandLogo.tsx) y la
// navegación según el estado de la sesión, enlace «Saltar al contenido» para el teclado y pie. La zona
// privada usa AppShell.
export const Layout = () => {
  const { state } = useAuth();
  const { closing, failed, run } = useSignOut();

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <a
        href="#contenido"
        className={`sr-only rounded-lg bg-surface px-4 py-2 font-semibold shadow-md focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 ${focusRingClass}`}
      >
        Saltar al contenido
      </a>

      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link
            to="/"
            className={`inline-flex min-h-11 min-w-11 items-center rounded-lg ${focusRingClass}`}
          >
            <BrandLogo />
          </Link>
          <nav aria-label="Principal" className="flex items-center gap-2">
            {state.status === 'authenticated' ? (
              <>
                <ButtonLink to="/app" size="sm" className="whitespace-nowrap">
                  Mi panel
                </ButtonLink>
                <Button
                  variant="ghost"
                  size="sm"
                  className="whitespace-nowrap"
                  onClick={() => void run()}
                  loading={closing}
                  loadingLabel="Cerrando…"
                >
                  Cerrar sesión
                </Button>
              </>
            ) : (
              <>
                <ButtonLink to="/login" variant="ghost" size="sm" className="whitespace-nowrap">
                  Iniciar sesión
                </ButtonLink>
                <ButtonLink to="/register" size="sm" className="whitespace-nowrap">
                  Crear cuenta
                </ButtonLink>
              </>
            )}
          </nav>
        </div>
        {failed && (
          <p role="alert" className="bg-red-50 px-4 py-2 text-center text-sm text-red-900">
            No hemos podido cerrar la sesión. Inténtalo de nuevo.
          </p>
        )}
      </header>

      <main
        id="contenido"
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 outline-none sm:px-6 sm:py-12"
      >
        <Outlet />
      </main>

      <footer className="border-t border-line bg-surface">
        <p className="mx-auto max-w-5xl px-4 py-4 text-sm text-balance text-ink-muted sm:px-6">
          Evolución Canina · Seguimiento del adiestramiento canino
        </p>
      </footer>
    </div>
  );
};
