import { Link, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useSignOut } from '../auth/useSignOut';
import { linkClass, secondaryButtonClass } from './ui';

// Marco de las páginas públicas: cabecera con la marca (solo texto: el logotipo oficial aún no está en
// el proyecto) y navegación según el estado de la sesión. La zona privada usa AppShell.
export const Layout = () => {
  const { state } = useAuth();
  const { closing, failed, run } = useSignOut();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <Link to="/" className="text-lg font-bold tracking-tight">
            Evolución Canina
          </Link>
          <nav aria-label="Principal" className="flex flex-wrap items-center gap-4 text-sm">
            {state.status === 'authenticated' ? (
              <>
                <Link to="/app" className={linkClass}>
                  Mi panel
                </Link>
                <button
                  type="button"
                  onClick={() => void run()}
                  disabled={closing}
                  className={secondaryButtonClass}
                >
                  {closing ? 'Cerrando…' : 'Cerrar sesión'}
                </button>
              </>
            ) : (
              <>
                <Link to="/login" className={linkClass}>
                  Iniciar sesión
                </Link>
                <Link to="/register" className={linkClass}>
                  Crear cuenta
                </Link>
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
      <main className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
        <Outlet />
      </main>
    </div>
  );
};
