import { useCallback, useEffect, useRef, useState } from 'react';
import { useBeforeUnload, useBlocker, type BlockerFunction } from 'react-router-dom';
import { useUnsavedChanges } from './unsavedChanges';

// Protección contra la pérdida de cambios sin guardar. Mientras `active` es verdadero:
//  - Navegación del router (enlaces, Atrás/Adelante y `navigate()`): `useBlocker` la detiene y `open` pasa
//    a verdadero para que la pantalla muestre su aviso. Solo se bloquea si cambia la ruta o la consulta.
//  - Cierre de sesión: el botón consulta antes (ver lib/unsavedChanges.tsx) y esta pantalla muestra el
//    mismo aviso.
//  - Recarga, cierre de pestaña o salida a otro sitio: el navegador muestra su propio aviso
//    (`beforeunload`; el texto no se puede personalizar y algunos navegadores solo lo muestran tras
//    interactuar con la página).
// Un único aviso para los dos primeros casos: `leave` continúa con lo que se había detenido y `stay` lo
// cancela. El aviso (UnsavedChangesDialog) se ocupa del foco. Si los cambios desaparecen con el aviso
// abierto (se guarda o se descarta), el aviso se cierra solo y la navegación detenida se cancela: se
// permanece en la página, nunca se navega sin que la persona lo haya decidido.
//
// Requiere un router de datos (createBrowserRouter), por useBlocker.

export const useUnsavedChangesGuard = (active: boolean) => {
  const { register } = useUnsavedChanges();
  const [asking, setAsking] = useState(false);
  const answer = useRef<((leave: boolean) => void) | null>(null);
  // Salida ya decidida (ver `release`): no se vuelve a bloquear.
  const released = useRef(false);

  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => {
      return (
        active &&
        !released.current &&
        currentLocation.pathname + currentLocation.search !==
          nextLocation.pathname + nextLocation.search
      );
    },
    [active],
  );
  const blocker = useBlocker(shouldBlock);

  useBeforeUnload(
    useCallback(
      (event: BeforeUnloadEvent) => {
        if (!active) return;
        event.preventDefault();
        event.returnValue = '';
      },
      [active],
    ),
  );

  // Cierre de sesión: se registra el estado y cómo preguntar. Al cambiar `active` o desmontar, una
  // pregunta pendiente se da por cancelada para que quien esperaba no se quede colgado.
  useEffect(() => {
    register({
      dirty: active,
      ask: () => {
        answer.current?.(false);
        setAsking(true);
        return new Promise<boolean>((resolve) => {
          answer.current = resolve;
        });
      },
      release: () => {
        released.current = true;
      },
    });
    return () => {
      register(null);
      released.current = false;
      answer.current?.(false);
      answer.current = null;
      setAsking(false);
    };
  }, [active, register]);

  // Sin cambios ya no hay nada que confirmar: se cancela la navegación detenida (`reset` no navega).
  const blocked = blocker.state === 'blocked';
  const resetBlocker = blocked ? blocker.reset : null;
  useEffect(() => {
    if (!active) resetBlocker?.();
  }, [active, resetBlocker]);

  const open = (blocked && active) || asking;

  const stay = () => {
    if (blocker.state === 'blocked') blocker.reset();
    answer.current?.(false);
    answer.current = null;
    setAsking(false);
  };

  const leave = () => {
    if (blocker.state === 'blocked') blocker.proceed();
    answer.current?.(true);
    answer.current = null;
    setAsking(false);
  };

  // Ruta a la que se intentaba ir (solo con una navegación del router detenida); null en otros casos,
  // como el cierre de sesión. Permite elegir el texto del aviso.
  const nextPath = blocker.state === 'blocked' ? blocker.location.pathname : null;

  return { open, stay, leave, nextPath };
};
