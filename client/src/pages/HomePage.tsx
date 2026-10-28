import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { buttonClass, secondaryButtonClass } from '../components/ui';
import { fetchHealth } from '../services/health';

type State = 'loading' | 'ok' | 'error';

export const HomePage = () => {
  const [state, setState] = useState<State>('loading');
  const { state: auth } = useAuth();

  useEffect(() => {
    const load = async () => {
      try {
        const health = await fetchHealth();
        setState(health.status === 'ok' ? 'ok' : 'error');
      } catch {
        setState('error');
      }
    };
    void load();
  }, []);

  return (
    <div className="py-6 text-center sm:py-12">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Evolución Canina</h1>
      <p className="mx-auto mt-3 max-w-md text-lg text-slate-600">
        Registra el adiestramiento de tu perro día a día y observa su progreso.
      </p>
      <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
        {auth.status === 'authenticated' ? (
          <Link to="/app" className={buttonClass}>
            Ir a mi panel
          </Link>
        ) : (
          <>
            <Link to="/register" className={buttonClass}>
              Crear cuenta
            </Link>
            <Link to="/login" className={secondaryButtonClass}>
              Iniciar sesión
            </Link>
          </>
        )}
      </div>
      <p className="mt-10 text-sm text-slate-500">
        Estado del servidor: {state === 'loading' && 'comprobando…'}
        {state === 'ok' && 'operativo'}
        {state === 'error' && 'no disponible'}
      </p>
    </div>
  );
};
