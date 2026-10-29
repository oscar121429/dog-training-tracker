import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { TrainingLogInput } from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { useRemote } from '../auth/useRemote';
import { TrainingLogForm, type TrainingLogFormResult } from '../components/TrainingLogForm';
import { Alert, Card, secondaryButtonClass } from '../components/ui';
import { originFrom } from '../lib/navigation';
import type { ApiOutcome } from '../services/api';
import { createTrainingLog, getTrainingLog, updateTrainingLog } from '../services/trainingLogs';

// Alta (/app/historial/nueva, con ?mascota= y ?ejercicio= opcionales para preseleccionar) y edición
// (/app/historial/:logId/editar) de sesiones. Comparten el formulario.
export const TrainingLogFormPage = () => {
  const { logId } = useParams();
  return logId === undefined ? <CreateLog /> : <EditLog logId={logId} />;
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
  return (outcome: ApiOutcome<unknown>): TrainingLogFormResult => {
    switch (outcome.kind) {
      case 'ok':
        return { ok: true };
      case 'validation':
        return { ok: false, fieldErrors: outcome.fieldErrors };
      case 'not_found':
        return {
          ok: false,
          message:
            'La sesión, la mascota o el nivel seleccionado ya no existe. Actualiza la página e inténtalo de nuevo.',
        };
      case 'unauthenticated':
        refresh();
        return { ok: false, message: 'Tu sesión ha caducado. Vuelve a iniciar sesión.' };
      default:
        return { ok: false, message: 'No hemos podido guardar la sesión. Inténtalo de nuevo.' };
    }
  };
};

const CreateLog = () => {
  const { state } = useAuth();
  const navigate = useNavigate();
  const toResult = useSubmitResult();
  const [params] = useSearchParams();
  const csrfToken = state.status === 'authenticated' ? state.session.csrfToken : '';
  const petId = params.get('mascota') ?? undefined;
  const exerciseId = params.get('ejercicio') ?? undefined;

  // Se vuelve a la ficha desde la que se abrió el formulario.
  const backTo =
    petId !== undefined
      ? `/app/mascotas/${encodeURIComponent(petId)}`
      : exerciseId !== undefined
        ? `/app/ejercicios/${encodeURIComponent(exerciseId)}`
        : '/app/historial';

  const submit = async (input: TrainingLogInput): Promise<TrainingLogFormResult> => {
    const outcome = await createTrainingLog(csrfToken, input);
    const result = toResult(outcome);
    if (outcome.kind === 'ok') navigate(backTo, { replace: true });
    return result;
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageTitle title="Registrar sesión" backTo={backTo} backLabel="Volver" />
      <Card>
        <TrainingLogForm
          preselect={{ petId, exerciseId }}
          submitLabel="Guardar sesión"
          cancelTo={backTo}
          onSubmit={submit}
        />
      </Card>
    </div>
  );
};

const EditLog = ({ logId }: { logId: string }) => {
  const { state: auth } = useAuth();
  const navigate = useNavigate();
  const toResult = useSubmitResult();
  const { state, reload } = useRemote(() => getTrainingLog(logId), logId);
  const csrfToken = auth.status === 'authenticated' ? auth.session.csrfToken : '';
  // Si se llegó desde la ficha de una mascota o de un ejercicio, se vuelve a ella (al guardar o
  // cancelar); si no, a la ficha de la sesión.
  const from = originFrom(useLocation().state);
  const detailPath = `/app/historial/${logId}`;
  const backTo = from ?? detailPath;

  const submit = async (input: TrainingLogInput): Promise<TrainingLogFormResult> => {
    const outcome = await updateTrainingLog(csrfToken, logId, input);
    const result = toResult(outcome);
    if (outcome.kind === 'ok') navigate(backTo, { replace: true });
    return result;
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageTitle
        title="Editar sesión"
        backTo={backTo}
        backLabel={from === undefined ? 'Volver a la sesión' : 'Volver'}
      />
      {state.status === 'loading' && (
        <p className="py-10 text-center text-slate-600" role="status">
          Cargando la sesión…
        </p>
      )}
      {state.status === 'not_found' && (
        <Card>
          <h2 className="text-lg font-semibold">Sesión no encontrada</h2>
          <p className="mt-2 text-slate-600">Esta sesión no existe o ya se ha eliminado.</p>
          <Link to="/app/historial" className={`${secondaryButtonClass} mt-4`}>
            Ver el historial
          </Link>
        </Card>
      )}
      {state.status === 'error' && (
        <div className="space-y-4">
          <Alert tone="error">No hemos podido cargar la sesión. Inténtalo de nuevo.</Alert>
          <button type="button" onClick={reload} className={secondaryButtonClass}>
            Reintentar
          </button>
        </div>
      )}
      {state.status === 'ready' && (
        <Card>
          <TrainingLogForm
            initial={state.data}
            submitLabel="Guardar cambios"
            cancelTo={backTo}
            onSubmit={submit}
          />
        </Card>
      )}
    </div>
  );
};
