import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { Pet, PetInput } from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { useRemote } from '../auth/useRemote';
import { Button, ButtonLink } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { LoadingState } from '../components/Loading';
import { PageHeader } from '../components/PageHeader';
import { PetForm, type PetFormResult } from '../components/PetForm';
import { PetPhotoField } from '../components/PetPhotoField';
import { Alert, Card } from '../components/ui';
import { usePetPhoto } from '../pets/usePetPhoto';
import { createPet, getPet, updatePet, type PetsOutcome } from '../services/pets';
import { uploadPetPhoto } from '../services/petPhoto';

// Alta (/app/mascotas/nueva) y edición (/app/mascotas/:petId/editar) comparten el formulario.
export const PetFormPage = () => {
  const { petId } = useParams();
  return petId === undefined ? <CreatePet /> : <EditPet petId={petId} />;
};

// Traduce el resultado de la API al del formulario. Una sesión que ya no vale vuelve a comprobarse
// (RequireAuth redirigirá a /login si hace falta).
const useSubmitResult = () => {
  const { refresh } = useAuth();
  return (outcome: PetsOutcome<unknown>): PetFormResult => {
    switch (outcome.kind) {
      case 'ok':
        return { ok: true };
      case 'validation':
        return { ok: false, fieldErrors: outcome.fieldErrors };
      case 'limit':
        return {
          ok: false,
          message: 'Has alcanzado el número máximo de mascotas. Elimina alguna para añadir otra.',
        };
      case 'not_found':
        return { ok: false, message: 'Esta mascota ya no existe.' };
      case 'unauthenticated':
        refresh();
        return { ok: false, message: 'Tu sesión ha caducado. Vuelve a iniciar sesión.' };
      default:
        return { ok: false, message: 'No hemos podido guardar los cambios. Inténtalo de nuevo.' };
    }
  };
};

const CreatePet = () => {
  const { state } = useAuth();
  const navigate = useNavigate();
  const toResult = useSubmitResult();
  const csrfToken = state.status === 'authenticated' ? state.session.csrfToken : '';
  // La mascota aún no existe: la fotografía recortada queda preparada (con su vista previa local) y se
  // sube justo después de crearla. La URL temporal de la vista previa se revoca al cambiarla o salir.
  const [staged, setStaged] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(
    () => () => {
      if (staged !== null) URL.revokeObjectURL(staged.url);
    },
    [staged],
  );

  const submit = async (input: PetInput): Promise<PetFormResult> => {
    const outcome = await createPet(csrfToken, input);
    const result = toResult(outcome);
    if (outcome.kind === 'ok') {
      // Si la fotografía falla, la mascota ya existe: se continúa a su ficha, que lo avisa.
      const photo =
        staged === null ? null : await uploadPetPhoto(csrfToken, outcome.data.id, staged.blob);
      navigate(`/app/mascotas/${outcome.data.id}`, {
        replace: true,
        state: photo !== null && photo.kind !== 'ok' ? { photoFailed: true } : null,
      });
    }
    return result;
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Añadir mascota"
        description="Cuéntanos lo básico de tu perro; el resto es opcional."
        back={{ to: '/app/mascotas', label: 'Mis mascotas' }}
      />
      <Card>
        <PetForm
          submitLabel="Guardar mascota"
          cancelTo="/app/mascotas"
          onSubmit={submit}
          renderPhoto={(name) => (
            <PetPhotoField
              name={name}
              photoUrl={staged?.url ?? null}
              note="Opcional. Se guardará junto con la mascota."
              onSave={async (blob) => {
                setStaged({ blob, url: URL.createObjectURL(blob) });
                return null;
              }}
              onRemove={async () => {
                setStaged(null);
                return null;
              }}
            />
          )}
        />
      </Card>
    </div>
  );
};

const EditPet = ({ petId }: { petId: string }) => {
  const { state: auth } = useAuth();
  const navigate = useNavigate();
  const toResult = useSubmitResult();
  const { state, reload } = useRemote(() => getPet(petId), petId);
  const csrfToken = auth.status === 'authenticated' ? auth.session.csrfToken : '';
  const detailPath = `/app/mascotas/${petId}`;

  const submit = async (input: PetInput): Promise<PetFormResult> => {
    const outcome = await updatePet(csrfToken, petId, input);
    const result = toResult(outcome);
    if (outcome.kind === 'ok') navigate(detailPath, { replace: true });
    return result;
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title="Editar mascota" back={{ to: detailPath, label: 'Volver a la ficha' }} />
      {state.status === 'loading' && <LoadingState label="Cargando la mascota…" />}
      {state.status === 'not_found' && (
        <EmptyState
          icon="paw"
          titleId="pet-edit-not-found"
          title="Mascota no encontrada"
          description="Esta mascota no existe o ya se ha eliminado."
          action={<ButtonLink to="/app/mascotas">Ver mis mascotas</ButtonLink>}
        />
      )}
      {state.status === 'error' && (
        <div className="space-y-4">
          <Alert tone="error">No hemos podido cargar la mascota. Inténtalo de nuevo.</Alert>
          <Button variant="secondary" onClick={reload}>
            Reintentar
          </Button>
        </div>
      )}
      {state.status === 'ready' && (
        <Card>
          <PetForm
            initial={state.data}
            submitLabel="Guardar cambios"
            cancelTo={detailPath}
            onSubmit={submit}
            renderPhoto={(name) => <EditPhoto pet={state.data} name={name} />}
          />
        </Card>
      )}
    </div>
  );
};

// En la edición la fotografía se guarda al confirmar el encuadre (no con «Guardar cambios»): así no se
// pierde ni se repite al enviar el resto de datos.
const EditPhoto = ({ pet, name }: { pet: Pet; name: string }) => {
  const { photoUrl, save, remove } = usePetPhoto(pet.id, pet.photoUrl);
  return (
    <PetPhotoField
      name={name}
      photoUrl={photoUrl}
      onSave={save}
      onRemove={remove}
      note="Los cambios de fotografía se guardan al confirmarlos; no hace falta pulsar «Guardar cambios»."
    />
  );
};
