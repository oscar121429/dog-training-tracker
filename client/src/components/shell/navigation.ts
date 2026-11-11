import type { IconName } from '../icons';

// Entradas de la navegación de la zona privada. Las usan la barra lateral (escritorio) y la barra inferior
// y el menú «Más» (móvil), así que las rutas viven en un solo sitio. No se añaden ni se quitan rutas.

export type NavKey = 'home' | 'train' | 'pets' | 'exercises' | 'history' | 'stats';

export interface NavEntry {
  key: NavKey;
  label: string;
  icon: IconName;
  // ¿Está activa para esta ruta?
  isActive: (pathname: string) => boolean;
}

const under = (base: string) => (pathname: string) =>
  pathname === base || pathname.startsWith(`${base}/`);

export const NAV: Record<NavKey, NavEntry> = {
  home: { key: 'home', label: 'Inicio', icon: 'home', isActive: (p) => p === '/app' },
  train: { key: 'train', label: 'Entrenar', icon: 'activity', isActive: under('/app/entrenar') },
  pets: { key: 'pets', label: 'Mis mascotas', icon: 'paw', isActive: under('/app/mascotas') },
  exercises: {
    key: 'exercises',
    label: 'Ejercicios',
    icon: 'dumbbell',
    isActive: under('/app/ejercicios'),
  },
  history: { key: 'history', label: 'Historial', icon: 'clock', isActive: under('/app/historial') },
  stats: {
    key: 'stats',
    label: 'Estadísticas',
    icon: 'chart',
    isActive: under('/app/estadisticas'),
  },
};

// Escritorio: todas, en el orden de siempre.
export const SIDEBAR_KEYS: readonly NavKey[] = [
  'home',
  'pets',
  'train',
  'exercises',
  'history',
  'stats',
];
// Móvil: la barra inferior y lo que queda dentro de «Más».
export const BOTTOM_KEYS: readonly NavKey[] = ['home', 'train', 'history', 'stats'];
export const MORE_KEYS: readonly NavKey[] = ['pets', 'exercises'];

// Destino de cada entrada. «Entrenar» va directamente a la mascota activa (un toque para entrenar); sin
// mascota activa, a la pantalla donde se elige.
export const pathFor = (key: NavKey, activePetId: string | null): string => {
  switch (key) {
    case 'home':
      return '/app';
    case 'train':
      return activePetId === null
        ? '/app/entrenar'
        : `/app/entrenar/${encodeURIComponent(activePetId)}`;
    case 'pets':
      return '/app/mascotas';
    case 'exercises':
      return '/app/ejercicios';
    case 'history':
      return '/app/historial';
    case 'stats':
      return '/app/estadisticas';
  }
};
