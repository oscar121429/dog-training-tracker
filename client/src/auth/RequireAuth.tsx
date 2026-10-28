import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { Alert, Card, buttonClass } from '../components/ui';
import { useAuth } from './AuthContext';

// Estas pantallas aparecen fuera de cualquier marco (aún no hay sesión confirmada): se centran solas.
const Centered = ({ children }: { children: ReactNode }) => (
  <div className="grid min-h-screen place-items-center bg-slate-50 p-4">
    <div className="w-full max-w-md text-center">{children}</div>
  </div>
);

// Guarda de la zona privada. Los hijos solo se renderizan con la sesión confirmada por el servidor:
// mientras se comprueba, si no hay sesión o si la comprobación falla, nunca se muestra contenido
// privado. La redirección usa `replace` para no dejar la zona privada en el historial.
export const RequireAuth = ({ children }: { children: ReactNode }) => {
  const { state, refresh } = useAuth();

  if (state.status === 'loading') {
    return (
      <Centered>
        <p className="text-slate-600" role="status">
          Comprobando tu sesión…
        </p>
      </Centered>
    );
  }

  if (state.status === 'anonymous') {
    return <Navigate to="/login" replace />;
  }

  if (state.status === 'error') {
    return (
      <Centered>
        <Card>
          <h1 className="text-xl font-semibold">No hemos podido comprobar tu sesión</h1>
          <div className="mt-4">
            <Alert tone="error">
              Ha habido un problema al conectar con el servidor. Inténtalo de nuevo en unos
              instantes.
            </Alert>
          </div>
          <button type="button" onClick={refresh} className={`${buttonClass} mt-4`}>
            Reintentar
          </button>
        </Card>
      </Centered>
    );
  }

  return <>{children}</>;
};
