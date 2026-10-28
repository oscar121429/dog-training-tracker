import { useCallback, useEffect, useRef, useState } from 'react';
import type { PetsOutcome } from '../services/pets';
import { useAuth } from './AuthContext';

export type Remote<T> =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'not_found' }
  | { status: 'ready'; data: T };

type Settled<T> = Exclude<Remote<T>, { status: 'loading' }>;

// Carga datos privados al montar (y cuando cambia `key` o se pide `reload`). Una respuesta 401/403
// vuelve a comprobar la sesión: si ya no es válida, RequireAuth redirige a /login. Si el efecto se
// desmonta antes de terminar, el resultado se ignora. Mientras el resultado guardado no corresponda a
// la petición actual, el estado es "loading" (se deriva al renderizar, sin setState en el efecto).
export const useRemote = <T>(load: () => Promise<PetsOutcome<T>>, key: string) => {
  const { refresh } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{ token: string; value: Settled<T> } | null>(null);
  const loadRef = useRef(load);
  const token = `${key}#${attempt}`;

  // La función de carga más reciente (se actualiza antes de lanzar la petición, en el mismo commit).
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const outcome = await loadRef.current();
      if (cancelled) return;
      switch (outcome.kind) {
        case 'ok':
          setSettled({ token, value: { status: 'ready', data: outcome.data } });
          break;
        case 'not_found':
          setSettled({ token, value: { status: 'not_found' } });
          break;
        case 'unauthenticated':
          refresh();
          break;
        default:
          setSettled({ token, value: { status: 'error' } });
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [token, refresh]);

  const state: Remote<T> =
    settled !== null && settled.token === token ? settled.value : { status: 'loading' };
  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  return { state, reload };
};
