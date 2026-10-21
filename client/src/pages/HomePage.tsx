import { useEffect, useState } from 'react';
import { fetchHealth } from '../services/health';

type State = 'loading' | 'ok' | 'error';

export const HomePage = () => {
  const [state, setState] = useState<State>('loading');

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
    <main className="mx-auto max-w-xl p-6">
      <h1 className="text-2xl font-bold">Dog Training App</h1>
      <p className="mt-2 text-slate-600">
        Estado del servidor: {state === 'loading' && 'comprobando…'}
        {state === 'ok' && 'operativo'}
        {state === 'error' && 'no disponible'}
      </p>
    </main>
  );
};
