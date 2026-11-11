import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  imageLayout,
  initialCrop,
  panCrop,
  pinchCrop,
  zoomCropAt,
  type CropState,
} from '../lib/photoCrop';
import {
  checkProcessedPhoto,
  processingErrorMessage,
  renderCroppedPhoto,
  type SourcePhoto,
} from '../lib/photoProcess';
import { Button } from './Button';
import { Icon } from './icons';
import { Alert } from './ui';

// Recorte cuadrado de la fotografía (modal). Pensado primero para el móvil:
//  - En pantallas pequeñas ocupa TODA la pantalla (hoja inferior con las áreas seguras del móvil); desde
//    `sm` es un cuadro centrado. Es el mismo componente: solo cambia el contenedor.
//  - El recuadro es siempre 1:1. Se arrastra la imagen con un dedo y se hace zoom con dos dedos (o con la
//    rueda del ratón). Como alternativa SIN gestos hay un control deslizante y botones «+» / «−», y el
//    recuadro se mueve también con las flechas del teclado.
//  - No hay recorte automático: el encuadre inicial está centrado y sin ampliar, y quien lo usa lo
//    ajusta. Las vistas previas (cuadrada, como en el listado) usan el mismo encuadre en directo.
//  - «Guardar fotografía» genera el JPEG final (≤ 512 KB) y lo entrega a `onConfirm`; si este devuelve un
//    mensaje (p. ej. un fallo de red) se muestra aquí y el encuadre se conserva para reintentar.
//  - Mientras está abierto, el resto de la página queda `inert`. Escape y «Cancelar» cierran.

export interface PhotoCropperProps {
  source: SourcePhoto;
  petName: string;
  // Devuelve null si todo fue bien (el padre cierra el recorte) o un mensaje de error.
  onConfirm: (photo: Blob) => Promise<string | null>;
  onCancel: () => void;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';
const ZOOM_STEP = 0.25;

// Imagen completa colocada con el encuadre: dentro de un contenedor cuadrado con `overflow-hidden`.
const CropImage = ({ source, crop }: { source: SourcePhoto; crop: CropState }) => {
  const layout = imageLayout(crop, source.width, source.height);
  return (
    <img
      src={source.url}
      alt=""
      draggable={false}
      className="pointer-events-none absolute max-w-none select-none"
      style={{
        width: `${layout.widthPct}%`,
        height: `${layout.heightPct}%`,
        left: `${layout.leftPct}%`,
        top: `${layout.topPct}%`,
      }}
    />
  );
};

export const PhotoCropper = ({ source, petName, onConfirm, onCancel }: PhotoCropperProps) => {
  const titleId = useId();
  const hintId = useId();
  const [host] = useState(() => document.createElement('div'));
  const panel = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [crop, setCrop] = useState<CropState>(() => initialCrop(source.width, source.height));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ onCancel, busy });
  useEffect(() => {
    latest.current = { onCancel, busy };
  });
  const { width, height } = source;

  // Modal real: contenedor propio en <body>, resto de la página inerte, sin desplazamiento del fondo y
  // foco devuelto al elemento que lo tenía al abrir.
  useLayoutEffect(() => {
    const previous = document.activeElement;
    document.body.appendChild(host);
    const inerted = Array.from(document.body.children).filter(
      (element) => element !== host && !element.hasAttribute('inert'),
    );
    inerted.forEach((element) => element.setAttribute('inert', ''));
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    viewport.current?.focus();
    return () => {
      inerted.forEach((element) => element.removeAttribute('inert'));
      document.body.style.overflow = overflow;
      host.remove();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [host]);

  const clientPoint = (event: { clientX: number; clientY: number }) => {
    const box = viewport.current?.getBoundingClientRect();
    return box === undefined
      ? { fx: 0.5, fy: 0.5, size: 0 }
      : {
          fx: Math.min(1, Math.max(0, (event.clientX - box.left) / (box.width || 1))),
          fy: Math.min(1, Math.max(0, (event.clientY - box.top) / (box.height || 1))),
          size: box.width,
        };
  };

  // Gestos: un puntero arrastra; dos hacen zoom y arrastre a la vez (pellizco). El pellizco se calcula
  // siempre desde el encuadre y los dedos del momento en que empezó (ver pinchCrop), sin acumular error.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{
    crop: CropState;
    distance: number;
    mid: { fx: number; fy: number };
  } | null>(null);
  const cropNow = useRef(crop);
  useEffect(() => {
    cropNow.current = crop;
  });
  const twoPoints = () => {
    const [a, b] = [...pointers.current.values()];
    if (!a || !b) return null;
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      mid: clientPoint({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 }),
    };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      const two = twoPoints();
      if (two !== null) pinch.current = { crop: cropNow.current, ...two };
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const previous = pointers.current.get(event.pointerId);
    if (previous === undefined) return;
    const next = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, next);
    if (pointers.current.size === 1) {
      const { size } = clientPoint(event);
      setCrop((current) =>
        panCrop(current, next.x - previous.x, next.y - previous.y, size, width, height),
      );
    } else if (pointers.current.size === 2 && pinch.current !== null) {
      const two = twoPoints();
      const start = pinch.current;
      if (two !== null) {
        setCrop(
          pinchCrop(start.crop, start.mid, start.distance, two.mid, two.distance, width, height),
        );
      }
    }
  };

  // Al levantar un dedo termina el pellizco; el que queda sigue arrastrando desde donde está (sin salto).
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  // Rueda del ratón (escritorio): zoom alrededor del puntero. Se registra a mano porque el `onWheel` de
  // React es pasivo y no permite impedir el desplazamiento de la página.
  useEffect(() => {
    const element = viewport.current;
    if (element === null) return undefined;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const fx = (event.clientX - box.left) / (box.width || 1);
      const fy = (event.clientY - box.top) / (box.height || 1);
      setCrop((current) =>
        zoomCropAt(current, current.zoom * Math.exp(-event.deltaY * 0.0015), fx, fy, width, height),
      );
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [width, height]);

  const setZoom = (zoom: number) =>
    setCrop((current) => zoomCropAt(current, zoom, 0.5, 0.5, width, height));

  const onViewportKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = 24;
    const size = viewport.current?.getBoundingClientRect().width || 300;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const move = moves[event.key];
    if (move !== undefined) {
      event.preventDefault();
      setCrop((current) => panCrop(current, move[0], move[1], size, width, height));
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      setCrop((current) => zoomCropAt(current, current.zoom + ZOOM_STEP, 0.5, 0.5, width, height));
    } else if (event.key === '-') {
      event.preventDefault();
      setCrop((current) => zoomCropAt(current, current.zoom - ZOOM_STEP, 0.5, 0.5, width, height));
    }
  };

  // Escape cierra y Tab circula solo dentro del diálogo.
  const onPanelKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      latest.current.onCancel();
      return;
    }
    if (event.key !== 'Tab' || panel.current === null) return;
    const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = items[0];
    const last = items[items.length - 1];
    if (first === undefined || last === undefined) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await renderCroppedPhoto(source, crop);
      const problem = await checkProcessedPhoto(blob);
      if (problem !== null) {
        setError(problem);
        return;
      }
      const failure = await onConfirm(blob);
      if (failure !== null) setError(failure);
    } catch (caught) {
      setError(processingErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    // Fondo: en pantallas pequeñas la hoja ocupa todo; desde `sm`, cuadro centrado sobre un velo.
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-ink/60 sm:items-center sm:p-6">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={hintId}
        onKeyDown={onPanelKey}
        className="flex h-dvh w-full flex-col bg-surface sm:h-auto sm:max-h-[min(100dvh-3rem,48rem)] sm:max-w-md sm:rounded-2xl sm:shadow-xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:pt-3">
          <h2 id={titleId} className="min-w-0 truncate text-lg font-semibold text-ink">
            Ajusta la fotografía <span className="sr-only">de {petName}</span>
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancelar y cerrar"
            className="grid size-11 shrink-0 place-items-center rounded-lg text-ink-muted hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4">
          <div
            ref={viewport}
            role="group"
            aria-label="Recuadro de recorte"
            aria-describedby={hintId}
            tabIndex={0}
            onKeyDown={onViewportKey}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onLostPointerCapture={onPointerEnd}
            data-testid="crop-viewport"
            className="relative mx-auto aspect-square w-full max-w-[min(24rem,42dvh)] cursor-grab touch-none overflow-hidden rounded-2xl bg-ink select-none active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <CropImage source={source} crop={crop} />
            {/* Rejilla de tercios: ayuda a encuadrar; no captura el puntero. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-2xl border border-white/70"
              style={{
                backgroundImage:
                  'linear-gradient(to right, transparent 33%, rgb(255 255 255 / .35) 33% calc(33% + 1px), transparent calc(33% + 1px) 66%, rgb(255 255 255 / .35) 66% calc(66% + 1px), transparent calc(66% + 1px)), linear-gradient(to bottom, transparent 33%, rgb(255 255 255 / .35) 33% calc(33% + 1px), transparent calc(33% + 1px) 66%, rgb(255 255 255 / .35) 66% calc(66% + 1px), transparent calc(66% + 1px))',
              }}
            />
          </div>
          <p id={hintId} className="text-center text-sm text-ink-muted">
            Arrastra la foto para encuadrarla. Pellizca o usa el zoom para acercar.
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setZoom(crop.zoom - ZOOM_STEP)}
              disabled={crop.zoom <= MIN_ZOOM}
              aria-label="Alejar"
              className="grid size-11 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink hover:bg-canvas disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <Icon name="minus" />
            </button>
            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.01}
              value={crop.zoom}
              onChange={(event) => setZoom(Number(event.target.value))}
              aria-label="Zoom"
              className="h-11 min-w-0 flex-1 accent-brand-700"
            />
            <button
              type="button"
              onClick={() => setZoom(crop.zoom + ZOOM_STEP)}
              disabled={crop.zoom >= MAX_ZOOM}
              aria-label="Acercar"
              className="grid size-11 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink hover:bg-canvas disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <Icon name="plus" />
            </button>
          </div>

          <div
            className="flex items-center gap-4 rounded-xl bg-canvas p-3"
            data-testid="crop-preview"
          >
            <span className="relative size-20 shrink-0 overflow-hidden rounded-2xl bg-slate-100">
              <CropImage source={source} crop={crop} />
            </span>
            <span className="relative size-12 shrink-0 overflow-hidden rounded-xl bg-slate-100">
              <CropImage source={source} crop={crop} />
            </span>
            <span className="relative size-8 shrink-0 overflow-hidden rounded-lg bg-slate-100">
              <CropImage source={source} crop={crop} />
            </span>
            <p className="min-w-0 text-sm text-ink-muted">Así se verá en la aplicación.</p>
          </div>

          {error !== null && <Alert tone="error">{error}</Alert>}
        </div>

        <footer className="flex flex-col-reverse gap-3 border-t border-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end sm:pb-3">
          <Button variant="secondary" size="lg" onClick={onCancel} className="sm:min-w-32">
            Cancelar
          </Button>
          <Button
            size="lg"
            onClick={() => void confirm()}
            loading={busy}
            loadingLabel="Guardando…"
            className="sm:min-w-44"
          >
            Guardar fotografía
          </Button>
        </footer>
      </div>
    </div>,
    host,
  );
};
