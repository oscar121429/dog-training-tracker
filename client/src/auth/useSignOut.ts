import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';

// Cierre de sesión compartido por las cabeceras. Solo se redirige a /login si el servidor confirma el
// cierre; si no, la sesión se conserva y `failed` permite avisar y reintentar.
export const useSignOut = () => {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const [closing, setClosing] = useState(false);
  const [failed, setFailed] = useState(false);

  const run = async () => {
    setClosing(true);
    setFailed(false);
    const closed = await signOut();
    setClosing(false);
    if (closed) {
      navigate('/login', { replace: true });
    } else {
      setFailed(true);
    }
  };

  return { closing, failed, run };
};
