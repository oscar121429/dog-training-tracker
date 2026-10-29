import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ExerciseInput } from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { useRemote } from '../auth/useRemote';
import { ExerciseForm, type ExerciseFormResult } from '../components/ExerciseForm';
import { Alert, Card, secondaryButtonClass } from '../components/ui';
import type { ApiOutcome } from '../services/api';
import { createExercise, getExercise, updateExercise } from '../services/exercises';

// Alta (/app/ejercicios/nuevo) y edición (/app/ejercicios/:exerciseId/editar) de ejercicios
// PERSONALIZADOS. Comparten el formulario.
export const ExerciseFormPage = () => {
  const { exerciseId } = useParams();
  return exerciseId === undefined ? <CreateExercise /> : <EditExercise exerciseId={exerciseId} />;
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
  return (outcome: ApiOutcome<unknown>): ExerciseFormResult => {
    switch (outcome.kind) {
      case 'ok':
        return { ok: true };
      case 'validation':
        return { ok: false, fieldErrors: outcome.fieldErrors };
      case 'limit':
        return {
          ok: false,
          message:
            'Has alcanzado el número máximo de ejercicios personalizados. Elimina alguno para crear otro.',
        };
      case 'conflict':
        return {
          ok: false,
          message:
            'No se puede quitar un nivel que tiene sesiones de entrenamiento registradas. Mantén ese nivel en el ejercicio.',
        };
      case 'not_found':
        return { ok: false, message: 'Este ejercicio ya no existe o no se puede editar.' };
      case 'unauthenticated':
        refresh();
        return { ok: false, message: 'Tu sesión ha caducado. Vuelve a iniciar sesión.' };
      default:
        return { ok: false, message: 'No hemos podido guardar los cambios. Inténtalo de nuevo.' };
    }
  };
};

const CreateExercise = () => {
  const { state } = useAuth();
  const navigate = useNavigate();
  const toResult = useSubmitResult();
  const csrfToken = state.status === 'authenticated' ? state.session.csrfToken : '';

  const submit = async (input: ExerciseInput): Promise<ExerciseFormResult> => {
    const outcome = await createExercise(csrfToken, input);
    const result = toResult(outcome);
    if (outcome.kind === 'ok') navigate(`/app/ejercicios/${outcome.data.id}`, { replace: true });
    return result;
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageTitle title="Crear ejercicio" backTo="/app/ejercicios" backLabel="Ejercicios" />
      <Card>
        <ExerciseForm
          submitLabel="Guardar ejercicio"
          cancelTo="/app/ejercicios"
          onSubmit={submit}
        />
      </Card>
    </div>
  );
};

const EditExercise = ({ exerciseId }: { exerciseId: string }) => {
  const { state: auth } = useAuth();
  const navigate = useNavigate();
  const toResult = useSubmitResult();
  const { state, reload } = useRemote(() => getExercise(exerciseId), exerciseId);
  const csrfToken = auth.status === 'authenticated' ? auth.session.csrfToken : '';
  const detailPath = `/app/ejercicios/${exerciseId}`;

  const submit = async (input: ExerciseInput): Promise<ExerciseFormResult> => {
    const outcome = await updateExercise(csrfToken, exerciseId, input);
    const result = toResult(outcome);
    if (outcome.kind === 'ok') navigate(detailPath, { replace: true });
    return result;
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageTitle title="Editar ejercicio" backTo={detailPath} backLabel="Volver al ejercicio" />
      {state.status === 'loading' && (
        <p className="py-10 text-center text-slate-600" role="status">
          Cargando el ejercicio…
        </p>
      )}
      {state.status === 'not_found' && (
        <Card>
          <h2 className="text-lg font-semibold">Ejercicio no encontrado</h2>
          <p className="mt-2 text-slate-600">Este ejercicio no existe o ya se ha eliminado.</p>
          <Link to="/app/ejercicios" className={`${secondaryButtonClass} mt-4`}>
            Ver los ejercicios
          </Link>
        </Card>
      )}
      {state.status === 'error' && (
        <div className="space-y-4">
          <Alert tone="error">No hemos podido cargar el ejercicio. Inténtalo de nuevo.</Alert>
          <button type="button" onClick={reload} className={secondaryButtonClass}>
            Reintentar
          </button>
        </div>
      )}
      {state.status === 'ready' && state.data.scope === 'global' && (
        <Card>
          <h2 className="text-lg font-semibold">Ejercicio predefinido</h2>
          <p className="mt-2 text-slate-600">
            Los ejercicios predefinidos están disponibles para todos y no se pueden editar. Puedes
            crear un ejercicio personalizado con tus propias instrucciones.
          </p>
          <Link to={detailPath} className={`${secondaryButtonClass} mt-4`}>
            Volver al ejercicio
          </Link>
        </Card>
      )}
      {state.status === 'ready' && state.data.scope === 'custom' && (
        <Card>
          <ExerciseForm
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
