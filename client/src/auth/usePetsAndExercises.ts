import { useMemo } from 'react';
import type { Exercise, Pet } from '@dog-training/shared';
import { listExercises } from '../services/exercises';
import { listPets } from '../services/pets';
import { useRemote, type Remote } from './useRemote';

export interface PetsAndExercises {
  pets: Pet[];
  exercises: Exercise[];
}

// Carga las mascotas y el catálogo de ejercicios accesibles de la persona autenticada, con los
// servicios y el patrón de siempre (useRemote: un 401/403 vuelve a comprobar la sesión). Cada lista se
// pide una sola vez al montar y solo se repite con `reload`.
//  - `state`: las dos juntas. «Cargando» mientras falte alguna; «error» si falla cualquiera.
//  - `pets` y `exercises`: el estado de cada lista por separado, para pantallas que pueden mostrarse
//    con una de ellas aunque la otra falle.
//  - `reload`: vuelve a pedir las dos.
export const usePetsAndExercises = () => {
  const pets = useRemote(listPets, 'pets');
  const exercises = useRemote(listExercises, 'exercises');

  const state = useMemo((): Remote<PetsAndExercises> => {
    if (pets.state.status === 'loading' || exercises.state.status === 'loading') {
      return { status: 'loading' };
    }
    if (pets.state.status !== 'ready' || exercises.state.status !== 'ready') {
      return { status: 'error' };
    }
    return { status: 'ready', data: { pets: pets.state.data, exercises: exercises.state.data } };
  }, [pets.state, exercises.state]);

  const reloadPets = pets.reload;
  const reloadExercises = exercises.reload;
  const reload = useMemo(
    () => () => {
      reloadPets();
      reloadExercises();
    },
    [reloadPets, reloadExercises],
  );

  return { state, pets: pets.state, exercises: exercises.state, reload };
};
