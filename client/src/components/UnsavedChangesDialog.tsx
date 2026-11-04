import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { buttonClass, secondaryButtonClass } from './ui';

// Aviso de «cambios sin guardar» como diálogo modal real, reutilizable por cualquier pantalla con
// borradores (editor del plan, «Entrenar»): los textos se personalizan por props. Solo presenta la pregunta: quien lo usa decide
// qué hacer con cada respuesta (ver lib/useUnsavedChangesGuard.ts).
//  - Se pinta en un portal colgado de <body>, fuera del resto de la aplicación, y mientras está abierto
//    el resto de hijos de <body> quedan `inert` (sin foco, sin clics y fuera del árbol de accesibilidad).
//  - role="alertdialog" y aria-modal="true", con título y descripción asociados.
//  - El foco entra en «Seguir editando» (la opción segura), Tab y Mayús+Tab circulan solo por el diálogo
//    y Escape equivale a «Seguir editando».
//  - Al cerrarse se quita `inert` y el foco vuelve al elemento que lo tenía al abrirse (si sigue en el
//    documento: p. ej. el enlace pulsado o el botón de cerrar sesión).

// Textos del aviso. Todos son opcionales y, si faltan, se usan los del editor del plan. Hay textos
// preparados para otras pantallas en lib/unsavedChangesTexts.ts.
export interface UnsavedChangesDialogTexts {
  title?: string | undefined;
  description?: string | undefined;
  // Botón que cancela la salida (el que recibe el foco y el que cierra Escape).
  stayLabel?: string | undefined;
  // Botón que confirma la salida y descarta los cambios.
  leaveLabel?: string | undefined;
}

interface UnsavedChangesDialogProps extends UnsavedChangesDialogTexts {
  onStay: () => void;
  onLeave: () => void;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export const UnsavedChangesDialog = ({
  onStay,
  onLeave,
  title = 'Hay cambios sin guardar',
  description = 'Si sales ahora, perderás los cambios que has hecho en el plan.',
  stayLabel = 'Seguir editando',
  leaveLabel = 'Salir sin guardar',
}: UnsavedChangesDialogProps) => {
  const titleId = useId();
  const descriptionId = useId();
  // Contenedor propio en <body> (se crea una vez; se inserta en el documento al montar).
  const [host] = useState(() => document.createElement('div'));
  const panel = useRef<HTMLDivElement>(null);
  const stayButton = useRef<HTMLButtonElement>(null);
  const latestOnStay = useRef(onStay);

  useEffect(() => {
    latestOnStay.current = onStay;
  });

  useLayoutEffect(() => {
    // Antes de mover el foco: quién lo tiene ahora es a quien se lo devolveremos.
    const previous = document.activeElement;
    document.body.appendChild(host);
    const inerted = Array.from(document.body.children).filter(
      (element) => element !== host && !element.hasAttribute('inert'),
    );
    for (const element of inerted) element.setAttribute('inert', '');
    stayButton.current?.focus();
    return () => {
      // Primero se reactiva el resto (un elemento inerte no admite foco) y después se devuelve el foco.
      for (const element of inerted) element.removeAttribute('inert');
      host.remove();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [host]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') latestOnStay.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // Trampa de foco: desde el último elemento Tab vuelve al primero, y Mayús+Tab desde el primero va al
  // último. Si el foco se hubiera salido del diálogo, entra de nuevo.
  const trapTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (first === undefined || last === undefined) return;
    const active = document.activeElement;
    const inside = active !== null && event.currentTarget.contains(active);
    if (event.shiftKey && (!inside || active === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!inside || active === last)) {
      event.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4">
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onKeyDown={trapTab}
        className="w-full max-w-md rounded-xl border border-amber-300 bg-amber-50 p-4 shadow-xl"
      >
        <h2 id={titleId} className="font-semibold text-amber-950">
          {title}
        </h2>
        <p id={descriptionId} className="mt-1 text-sm text-amber-950">
          {description}
        </p>
        <div className="mt-4 flex flex-col-reverse gap-3 sm:flex-row">
          <button type="button" onClick={onLeave} className={secondaryButtonClass}>
            {leaveLabel}
          </button>
          <button type="button" ref={stayButton} onClick={onStay} className={buttonClass}>
            {stayLabel}
          </button>
        </div>
      </div>
    </div>,
    host,
  );
};
