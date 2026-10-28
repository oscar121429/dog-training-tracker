import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { AuthSessionResponse } from '@dog-training/shared';
import { fetchSession, logout as logoutRequest } from '../services/auth';

// Estado de autenticación en memoria. La sesión real es la cookie HttpOnly del servidor; aquí solo
// se guarda lo que devuelve la API (usuario y token CSRF), nunca en localStorage ni sessionStorage.
export type AuthState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'error' }
  | { status: 'authenticated'; session: AuthSessionResponse };

type AuthContextValue = {
  state: AuthState;
  // Guarda la sesión recién creada por el login.
  signIn: (session: AuthSessionResponse) => void;
  // Devuelve false si el servidor no confirmó el cierre (la sesión sigue viva y se puede reintentar).
  signOut: () => Promise<boolean>;
  // Vuelve a consultar la sesión (reintento tras un error del servidor).
  refresh: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  // Una única consulta al montar (y otra por cada reintento explícito). Si el efecto se desmonta
  // antes de terminar, la petición se cancela y su resultado se ignora.
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const outcome = await fetchSession(controller.signal);
      if (controller.signal.aborted) return;
      if (outcome.kind === 'authenticated') {
        setState({ status: 'authenticated', session: outcome.session });
      } else {
        setState({ status: outcome.kind });
      }
    };
    void load();
    return () => controller.abort();
  }, [attempt]);

  const signIn = useCallback((session: AuthSessionResponse) => {
    setState({ status: 'authenticated', session });
  }, []);

  const signOut = useCallback(async () => {
    if (state.status !== 'authenticated') return true;
    const outcome = await logoutRequest(state.session.csrfToken);
    if (outcome === 'error') return false;
    setState({ status: 'anonymous' });
    return true;
  }, [state]);

  const refresh = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((value) => value + 1);
  }, []);

  const value = useMemo(
    () => ({ state, signIn, signOut, refresh }),
    [state, signIn, signOut, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextValue => {
  const context = useContext(AuthContext);
  if (context === null) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return context;
};
