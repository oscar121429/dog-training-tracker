import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useUnsavedChanges } from '../lib/unsavedChanges';
import { useAuth } from './AuthContext';

// Cierre de sesión compartido por las cabeceras. Solo se redirige a /login si el servidor confirma el
// cierre; si no, la sesión se conserva y `failed` permite avisar y reintentar. Antes de cerrar, si la
// pantalla tiene cambios sin guardar, pide confirmación (si se cancela, no se hace nada).
export const useSignOut = () => {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const { confirmLeave, release } = useUnsavedChanges();
  const [closing, setClosing] = useState(false);
  const [failed, setFailed] = useState(false);

  const run = async () => {
    // Si la pantalla actual tiene cambios sin guardar, se pregunta antes de tocar la sesión.
    const leave = confirmLeave();
    if (leave !== true && !(await leave)) return;
    setClosing(true);
    setFailed(false);
    const closed = await signOut();
    setClosing(false);
    if (closed) {
      // La sesión ya está cerrada: la pantalla con cambios sin guardar no debe bloquear esta salida.
      release();
      navigate('/login', { replace: true });
    } else {
      setFailed(true);
    }
  };

  return { closing, failed, run };
};
