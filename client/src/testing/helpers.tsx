import type { Exercise, Pet, TrainingLog } from '@dog-training/shared';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router-dom';
import { App } from '../App';

// Utilidades de las pruebas de componentes. Se renderiza la aplicación real (rutas, AuthProvider y
// guardas) y se simula solo la capa de red/servicios.

export const USER = { id: '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10', email: 'ana@example.com' };
export const SESSION = { user: USER, csrfToken: 'csrf-token-de-prueba' };

type Entry = string | { pathname: string; state?: unknown };

// Renderiza unas rutas con el mismo tipo de router que la aplicación (un router de datos, en memoria).
// Devuelve también el router, para navegar desde el test (p. ej. `router.navigate(-1)` es «Atrás»).
export const renderRoutes = (routes: RouteObject[], entry: Entry) => {
  const router = createMemoryRouter(routes, { initialEntries: [entry] });
  return { ...render(<RouterProvider router={router} />), router };
};

// `entry` puede ser una ruta o { pathname, state } (estado de navegación, p. ej. el origen de una sesión).
export const renderApp = (entry: Entry) => renderRoutes([{ path: '*', element: <App /> }], entry);

// Promesa que se resuelve a mano, para observar los estados intermedios (p. ej. "cargando").
export const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

export const PRIVATE_TEXT = 'Actividad reciente';

// Mascota de ejemplo para las pruebas (datos ficticios).
export const PET: Pet = {
  id: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
  name: 'Luna',
  breed: 'Border collie',
  birthDate: '2022-02-28',
  weightKg: 12.5,
  sex: 'hembra',
  notes: 'Muy activa',
  photoUrl: null,
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
};

// Ejercicios de ejemplo (datos ficticios): uno predefinido y uno personalizado.
const level = (id: string, difficulty: Exercise['levels'][number]['difficulty']) => ({
  id,
  difficulty,
  instructions: 'Instrucciones del nivel ' + difficulty,
  successCriteria: 'Criterio del nivel ' + difficulty,
});

export const GLOBAL_EXERCISE: Exercise = {
  id: '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01',
  scope: 'global',
  name: 'Sentado',
  category: 'obediencia',
  description: 'Que se siente cuando se lo pides.',
  levels: [
    level('8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11', 'facil'),
    level('8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b12', 'intermedio'),
    level('8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b13', 'avanzado'),
  ],
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
};

// Sesión de entrenamiento de ejemplo (datos ficticios): Luna, Sentado, nivel fácil.
export const LOG: TrainingLog = {
  id: '9c1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01',
  petId: PET.id,
  petName: 'Luna',
  exerciseId: '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01',
  exerciseName: 'Sentado',
  levelId: '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
  difficulty: 'facil',
  shift: null,
  trainedOn: '2026-10-28',
  score: 4,
  notes: 'Muy bien en casa',
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
};

export const CUSTOM_EXERCISE: Exercise = {
  id: '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b02',
  scope: 'custom',
  name: 'Giro propio',
  category: 'correa',
  description: null,
  levels: [level('8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b21', 'facil')],
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
};

// Simula el ancho de la pantalla: `true` = escritorio (barra lateral), `false` = móvil (barra inferior).
// Sin esto, el entorno de pruebas no tiene `matchMedia` y la aplicación se monta como escritorio.
// Devuelve la función que lo restaura (llamarla en `afterEach`).
export const mockViewport = (desktop: boolean): (() => void) => {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width') ? desktop : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
};
