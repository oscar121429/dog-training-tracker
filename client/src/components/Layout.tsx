import { useState } from 'react';
import { Link, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { linkClass, secondaryButtonClass } from './ui';

// Marco común: cabecera con la marca (solo texto: el logotipo oficial aún no está en el proyecto) y
// navegación según el estado de la sesión.
export const Layout = () => {
  const { state, signOut } = useAuth();
  const navigate = useNavigate();
  const [closing, setClosing] = useState(false);
  const [closeFailed, setCloseFailed] = useState(false);

  const handleSignOut = async () => {
    setClosing(true);
    setCloseFailed(false);
    const closed = await signOut();
    setClosing(false);
    if (closed) {
      navigate('/login', { replace: true });
    } else {
      setCloseFailed(true);
    }
  };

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
                  onClick={() => void handleSignOut()}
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
        {closeFailed && (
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
