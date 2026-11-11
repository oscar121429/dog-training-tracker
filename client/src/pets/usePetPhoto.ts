import { useCallback, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { deletePetPhoto, uploadPetPhoto, type PhotoOutcome } from '../services/petPhoto';
import { useActivePet } from './ActivePet';

// Fotografía de una mascota que YA existe (ficha y edición): guarda y elimina en el servidor y deja la
// aplicación al día sin recargar la página:
//  - `photoUrl` refleja al instante el cambio en la propia pantalla (sin volver a pedir la mascota, que
//    desmontaría el formulario y perdería lo escrito).
//  - Se vuelve a pedir la lista de mascotas del estado compartido (`useActivePet().reload`): así la
//    cabecera, el Inicio, Estadísticas y el listado muestran la foto nueva (o el avatar predeterminado).
// Las funciones devuelven null si todo fue bien o un mensaje comprensible.

export const photoFailureMessage = (outcome: PhotoOutcome): string | null => {
  switch (outcome.kind) {
    case 'ok':
    case 'aborted':
      return null;
    case 'invalid':
      return outcome.message;
    case 'not_found':
      return 'Esta mascota ya no existe.';
    case 'unauthenticated':
      return 'Tu sesión ha caducado. Vuelve a iniciar sesión.';
    default:
      return 'No hemos podido guardar la fotografía. Comprueba tu conexión e inténtalo de nuevo.';
  }
};

export const usePetPhoto = (petId: string, serverPhotoUrl: string | null) => {
  const { state, refresh } = useAuth();
  const { reload } = useActivePet();
  // Valor mientras la pantalla no ha vuelto a pedir la mascota: undefined = el del servidor.
  const [override, setOverride] = useState<string | null | undefined>(undefined);
  const csrfToken = state.status === 'authenticated' ? state.session.csrfToken : '';

  const finish = useCallback(
    (outcome: PhotoOutcome, nextUrl: string | null): string | null => {
      if (outcome.kind === 'ok') {
        setOverride(nextUrl);
        reload();
      } else if (outcome.kind === 'unauthenticated') {
        refresh();
      }
      return photoFailureMessage(outcome);
    },
    [reload, refresh],
  );

  const save = useCallback(
    async (photo: Blob, signal: AbortSignal): Promise<string | null> => {
      const outcome = await uploadPetPhoto(csrfToken, petId, photo, signal);
      return finish(outcome, outcome.kind === 'ok' ? outcome.photoUrl : null);
    },
    [csrfToken, petId, finish],
  );

  const remove = useCallback(
    async (signal: AbortSignal): Promise<string | null> =>
      finish(await deletePetPhoto(csrfToken, petId, signal), null),
    [csrfToken, petId, finish],
  );

  return {
    photoUrl: override === undefined ? serverPhotoUrl : override,
    save,
    remove,
  };
};
