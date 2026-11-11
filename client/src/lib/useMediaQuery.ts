import { useSyncExternalStore } from 'react';

// Resultado de una media query de CSS, actualizado cuando cambia (p. ej. al girar el móvil). Sirve para
// montar UNA sola navegación (escritorio o móvil) en lugar de las dos con una oculta por CSS: así no hay
// enlaces duplicados en el árbol de accesibilidad ni en las pruebas. Sin `matchMedia` (entornos sin
// navegador, como las pruebas) devuelve `fallback`.
export const useMediaQuery = (query: string, fallback: boolean): boolean =>
  useSyncExternalStore(
    (notify) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => {};
      }
      const list = window.matchMedia(query);
      list.addEventListener('change', notify);
      return () => list.removeEventListener('change', notify);
    },
    () =>
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(query).matches
        : fallback,
    () => fallback,
  );

// Breakpoint `md` de Tailwind (768 px): a partir de aquí, barra lateral; por debajo, barra inferior.
export const DESKTOP_QUERY = '(min-width: 768px)';
