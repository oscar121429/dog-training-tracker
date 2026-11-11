// Estados de carga reutilizables. Toda animación se desactiva con `prefers-reduced-motion`
// (`motion-reduce:animate-none`): el indicador queda quieto pero sigue visible.

// Mensaje de carga: anuncia el texto a los lectores de pantalla (`role="status"`) y lleva un indicador
// discreto.
export const LoadingState = ({ label = 'Cargando…' }: { label?: string }) => (
  <p
    role="status"
    className="flex items-center justify-center gap-3 py-10 text-center text-ink-muted"
  >
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className="size-5 animate-spin text-brand-700 motion-reduce:animate-none"
      data-testid="loading-spinner"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" className="opacity-25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
    {label}
  </p>
);

// Bloque de esqueleto. Es decorativo (`aria-hidden`): el significado lo da un `LoadingState` o el
// `aria-busy` del contenedor. Se dimensiona con `className` (p. ej. `h-4 w-1/2`).
export const Skeleton = ({ className = 'h-4 w-full' }: { className?: string }) => (
  <div
    aria-hidden="true"
    data-testid="skeleton"
    className={`animate-pulse rounded-md bg-slate-200 motion-reduce:animate-none ${className}`}
  />
);

// Varias líneas de texto (la última, más corta).
export const SkeletonLines = ({ lines = 3 }: { lines?: number }) => (
  <div aria-hidden="true" className="space-y-2">
    {Array.from({ length: lines }, (_, index) => (
      <Skeleton
        key={index}
        className={index === lines - 1 && lines > 1 ? 'h-4 w-2/3' : 'h-4 w-full'}
      />
    ))}
  </div>
);

// Tarjeta de carga: mismo marco que las tarjetas reales, con `aria-busy` y un texto solo para lectores
// de pantalla.
export const SkeletonCard = ({
  lines = 3,
  label = 'Cargando…',
}: {
  lines?: number;
  label?: string;
}) => (
  <div
    aria-busy="true"
    className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
  >
    <span role="status" className="sr-only">
      {label}
    </span>
    <Skeleton className="h-5 w-1/3" />
    <SkeletonLines lines={lines} />
  </div>
);
