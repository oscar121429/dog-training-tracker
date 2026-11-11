import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { generatePath, matchPath, useLocation, useNavigate } from 'react-router-dom';
import type { Pet } from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { listPets } from '../services/pets';

// Mascota activa, compartida por todas las pantallas de la zona privada (cabecera, Inicio, Estadísticas y
// «Entrenar»). Decisiones de diseño:
//
//  - UNA sola fuente de verdad: la lista de mascotas se carga aquí, una vez, y `selectedId` es el único
//    estado de selección. Las pantallas leen `activePet`; ninguna guarda su propia copia.
//  - Vive en memoria, mientras el marco (AppShell) está montado: se conserva al navegar entre secciones
//    sin tocar `localStorage` ni la URL. Al recargar la página se parte de la primera mascota (salvo en
//    las rutas que llevan la mascota en la URL, que mandan: ver abajo). No hay almacenamiento persistente.
//  - Las rutas que ya identifican una mascota (`/app/entrenar/:petId/:fecha?`, `/app/mascotas/:petId`,
//    `.../plan` y `.../editar`) siguen mandando: al entrar en una, la mascota activa pasa a ser la suya.
//  - Cambiar de mascota desde la cabecera en una de esas rutas NAVEGA a la misma pantalla de la otra
//    mascota con el router (`navigate`), de modo que los avisos de cambios sin guardar del editor y de
//    «Entrenar» actúan como con cualquier otro enlace; la selección solo cambia cuando la navegación se
//    completa. En el resto de pantallas cambia al instante.
//  - La lista se vuelve a pedir al entrar en cualquier ruta de `/app/mascotas…` (ahí se crean, editan y
//    eliminan), conservando la anterior mientras tanto (sin parpadeos).

export type PetsState =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: Pet[] };

interface ActivePetValue {
  pets: PetsState;
  // La mascota seleccionada si existe; si no, la primera; null sin mascotas o sin lista.
  activePet: Pet | null;
  select: (petId: string) => void;
  reload: () => void;
}

const ActivePetContext = createContext<ActivePetValue | null>(null);

// Rutas que contienen la mascota. De más a menos específica.
const PET_ROUTES = [
  '/app/entrenar/:petId/:fecha',
  '/app/entrenar/:petId',
  '/app/mascotas/:petId/plan',
  '/app/mascotas/:petId/editar',
  '/app/mascotas/:petId',
] as const;

// `nueva` no es una mascota (/app/mascotas/nueva).
const NOT_A_PET = 'nueva';

export const petRouteOf = (pathname: string) => {
  for (const pattern of PET_ROUTES) {
    const match = matchPath({ path: pattern, end: true }, pathname);
    const petId = match?.params.petId;
    if (match && petId && petId !== NOT_A_PET) return { pattern, params: match.params, petId };
  }
  return null;
};

// La misma pantalla para otra mascota (conserva la fecha de «Entrenar»), o null si la ruta no lleva mascota.
export const pathForPet = (pathname: string, petId: string): string | null => {
  const route = petRouteOf(pathname);
  if (!route) return null;
  return generatePath(route.pattern, { ...route.params, petId });
};

export const ActivePetProvider = ({ children }: { children: ReactNode }) => {
  const { refresh } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [pets, setPets] = useState<PetsState>({ status: 'loading' });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Carga (y recarga) de la lista. Fuera de /app/mascotas la clave no cambia: no se vuelve a pedir.
  const refreshKey = pathname.startsWith('/app/mascotas') ? pathname : 'static';
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const outcome = await listPets();
      if (cancelled) return;
      if (outcome?.kind === 'ok') {
        setPets({ status: 'ready', data: outcome.data });
      } else if (outcome?.kind === 'unauthenticated') {
        refresh();
      } else {
        // Un fallo al refrescar no borra la lista que ya se tenía.
        setPets((previous) => (previous.status === 'ready' ? previous : { status: 'error' }));
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [refreshKey, attempt, refresh]);

  // Las rutas que llevan la mascota mandan sobre la selección: al entrar en una (o al llegar la lista
  // estando ya en ella), su mascota pasa a ser la seleccionada. Se ajusta durante el renderizado, no en un
  // efecto: el cambio de selección se aplica en el mismo pintado, sin un fotograma con la mascota
  // anterior. `syncedRoutePetId` evita volver a imponerla en cada recarga de la lista, así que un cambio
  // posterior hecho desde la cabecera no se pisa.
  const list = pets.status === 'ready' ? pets.data : null;
  const routePetId = petRouteOf(pathname)?.petId ?? null;
  const routePetToSync =
    routePetId !== null && list?.some((pet) => pet.id === routePetId) ? routePetId : null;
  const [syncedRoutePetId, setSyncedRoutePetId] = useState<string | null>(null);
  if (routePetToSync !== syncedRoutePetId) {
    setSyncedRoutePetId(routePetToSync);
    if (routePetToSync !== null) setSelectedId(routePetToSync);
  }

  const activePet = useMemo(
    () => list?.find((pet) => pet.id === selectedId) ?? list?.[0] ?? null,
    [list, selectedId],
  );

  const select = useCallback(
    (petId: string) => {
      const target = pathForPet(pathname, petId);
      if (target !== null) {
        // La pantalla lleva la mascota en la URL: se navega (con los avisos de cambios sin guardar) y la
        // selección se actualiza al llegar.
        navigate(target);
      } else {
        setSelectedId(petId);
      }
    },
    [pathname, navigate],
  );

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  const value = useMemo(
    () => ({ pets, activePet, select, reload }),
    [pets, activePet, select, reload],
  );
  return <ActivePetContext.Provider value={value}>{children}</ActivePetContext.Provider>;
};

export const useActivePet = (): ActivePetValue => {
  const value = useContext(ActivePetContext);
  if (value === null) throw new Error('useActivePet debe usarse dentro de ActivePetProvider');
  return value;
};
