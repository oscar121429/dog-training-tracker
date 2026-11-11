import { useState } from 'react';
import type { Pet } from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { deletePet } from '../services/pets';
import { Button } from './Button';
import { Alert } from './ui';

// Eliminar una mascota con confirmación. Lo comparten la ficha y el listado: el primer paso es un botón
// discreto («Eliminar» / «Eliminar mascota», según `label`); el segundo, un aviso (`alertdialog`) que
// explica que se borran también su plan y todo su historial de entrenamientos y que no se puede deshacer.
// La lógica es la de siempre: DELETE con el token CSRF; 404 se trata como eliminada; sin sesión se vuelve a
// comprobar; cualquier otro fallo avisa y permite reintentar. `onDeleted` dice qué hacer después (la ficha
// vuelve al listado; el listado recarga).

type DeleteState = 'idle' | 'confirming' | 'deleting' | 'error';

interface Props {
  pet: Pet;
  onDeleted: () => void;
  label?: string;
  size?: 'md' | 'sm';
}

export const PetDeleteControl = ({
  pet,
  onDeleted,
  label = 'Eliminar mascota',
  size = 'md',
}: Props) => {
  const { state, refresh } = useAuth();
  const [deleteState, setDeleteState] = useState<DeleteState>('idle');

  const confirmDelete = async () => {
    if (state.status !== 'authenticated') return;
    setDeleteState('deleting');
    const outcome = await deletePet(state.session.csrfToken, pet.id);
    if (outcome.kind === 'ok' || outcome.kind === 'not_found') {
      onDeleted();
    } else if (outcome.kind === 'unauthenticated') {
      refresh();
    } else {
      setDeleteState('error');
    }
  };

  if (deleteState === 'idle') {
    return (
      <Button
        variant="dangerOutline"
        size={size}
        aria-label={size === 'sm' ? `${label} ${pet.name}` : undefined}
        onClick={() => setDeleteState('confirming')}
      >
        {label}
      </Button>
    );
  }

  return (
    <div
      role="alertdialog"
      aria-labelledby={`delete-title-${pet.id}`}
      aria-describedby={`delete-description-${pet.id}`}
      className="w-full rounded-xl border border-red-200 bg-red-50 p-4"
    >
      <h2 id={`delete-title-${pet.id}`} className="font-semibold text-red-900">
        ¿Eliminar a {pet.name}?
      </h2>
      <p id={`delete-description-${pet.id}`} className="mt-1 text-sm text-red-900">
        Se borrarán sus datos de forma permanente y también todo su historial de entrenamientos.
        Esta acción no se puede deshacer.
      </p>
      {deleteState === 'error' && (
        <div className="mt-3">
          <Alert tone="error">No hemos podido eliminar la mascota. Inténtalo de nuevo.</Alert>
        </div>
      )}
      <div className="mt-4 flex flex-col-reverse gap-3 sm:flex-row">
        <Button
          variant="secondary"
          autoFocus
          disabled={deleteState === 'deleting'}
          onClick={() => setDeleteState('idle')}
        >
          Cancelar
        </Button>
        <Button
          variant="danger"
          loading={deleteState === 'deleting'}
          loadingLabel="Eliminando…"
          onClick={() => void confirmDelete()}
        >
          Sí, eliminar
        </Button>
      </div>
    </div>
  );
};
