import { Link, useNavigate, useParams } from 'react-router-dom';
import type { PetInput } from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { useRemote } from '../auth/useRemote';
import { PetForm, type PetFormResult } from '../components/PetForm';
import { Alert, Card, secondaryButtonClass } from '../components/ui';
import { createPet, getPet, updatePet, type PetsOutcome } from '../services/pets';

// Alta (/app/mascotas/nueva) y edición (/app/mascotas/:petId/editar) comparten el formulario.
export const PetFormPage = () => {
  const { petId } = useParams();
  return petId === undefined ? <CreatePet /> : <EditPet petId={petId} />;
};

const PageTitle = ({
  title,
  backTo,
  backLabel,
}: {
  title: string;
  backTo: string;
  backLabel: string;
}) => (
  <div>
    <Link to={backTo} className="text-sm font-medium text-slate-600 hover:text-slate-900">
      ← {backLabel}
    </Link>
    <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
  </div>
);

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

  const submit = async (input: PetInput): Promise<PetFormResult> => {
    const outcome = await createPet(csrfToken, input);
    const result = toResult(outcome);
    if (outcome.kind === 'ok') navigate(`/app/mascotas/${outcome.data.id}`, { replace: true });
    return result;
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageTitle title="Añadir mascota" backTo="/app/mascotas" backLabel="Mis mascotas" />
      <Card>
        <PetForm submitLabel="Guardar mascota" cancelTo="/app/mascotas" onSubmit={submit} />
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
      <PageTitle title="Editar mascota" backTo={detailPath} backLabel="Volver a la ficha" />
      {state.status === 'loading' && (
        <p className="py-10 text-center text-slate-600" role="status">
          Cargando la mascota…
        </p>
      )}
      {state.status === 'not_found' && (
        <Card>
          <h2 className="text-lg font-semibold">Mascota no encontrada</h2>
          <p className="mt-2 text-slate-600">Esta mascota no existe o ya se ha eliminado.</p>
          <Link to="/app/mascotas" className={`${secondaryButtonClass} mt-4`}>
            Ver mis mascotas
          </Link>
        </Card>
      )}
      {state.status === 'error' && (
        <div className="space-y-4">
          <Alert tone="error">No hemos podido cargar la mascota. Inténtalo de nuevo.</Alert>
          <button type="button" onClick={reload} className={secondaryButtonClass}>
            Reintentar
          </button>
        </div>
      )}
      {state.status === 'ready' && (
        <Card>
          <PetForm
            initial={state.data}
            submitLabel="Guardar cambios"
            cancelTo={detailPath}
            onSubmit={submit}
          />
        </Card>
      )}
    </div>
  );
};
