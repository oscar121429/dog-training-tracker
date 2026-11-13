import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
// Coherencia con el estado de la pantalla: `active` es el estado del render, pero quienes protegen la
// salida (el registro del cierre de sesión, `useBlocker` y `beforeunload`) lo consultan MÁS TARDE, desde
// eventos. Si se enteraran en un `useEffect`, habría un intervalo (entre el commit y la tarea que ejecuta
// los efectos pasivos) en el que la pantalla ya se ve sin cambios (p. ej. «Plan guardado») pero la
// protección sigue creyendo que los hay: un clic en ese intervalo preguntaría sin motivo y, al cancelarse
// esa pregunta sola cuando por fin se ejecuta el efecto, el cierre de sesión o la navegación no harían
// nada. Por eso `active` se publica en `activeRef` y se registra en un `useLayoutEffect`, que se ejecuta de
// forma síncrona dentro del commit, antes de que el navegador pueda entregar cualquier evento. Y por eso
// el bloqueo del router y el aviso del navegador leen `activeRef` al ejecutarse, en lugar de depender de
// una función que el router solo actualiza en un efecto propio (`useBlocker` lo hace así).
//
// Requiere un router de datos (createBrowserRouter), por useBlocker.

export const useUnsavedChangesGuard = (active: boolean) => {
  const { register } = useUnsavedChanges();
  const [asking, setAsking] = useState(false);
  const answer = useRef<((leave: boolean) => void) | null>(null);
  // Salida ya decidida (ver `release`): no se vuelve a bloquear.
  const released = useRef(false);
  // Último `active` confirmado (commit). Se actualiza en `useLayoutEffect`, no durante el render (un render
  // descartado no debe cambiarlo) ni en un efecto pasivo (llegaría tarde: ver el comentario de arriba).
  const activeRef = useRef(active);

  // Función estable: lee `activeRef` en el momento de decidir, así que no hay una copia antigua de `active`
  // en el router mientras este actualiza (en un efecto) la función que tiene registrada.
  const shouldBlock = useCallback<BlockerFunction>(({ currentLocation, nextLocation }) => {
    return (
      activeRef.current &&
      !released.current &&
      currentLocation.pathname + currentLocation.search !==
        nextLocation.pathname + nextLocation.search
    );
  }, []);
  const blocker = useBlocker(shouldBlock);

  useBeforeUnload(
    useCallback((event: BeforeUnloadEvent) => {
      if (!activeRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    }, []),
  );

  // Cierre de sesión: se registra el estado y cómo preguntar. Al cambiar `active` o desmontar, una
  // pregunta pendiente se da por cancelada para que quien esperaba no se quede colgado.
  useLayoutEffect(() => {
    activeRef.current = active;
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
