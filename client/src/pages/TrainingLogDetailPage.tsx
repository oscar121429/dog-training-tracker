import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useRemote } from '../auth/useRemote';
import { LogShiftBadge } from '../components/ShiftBadge';
import { DeleteLog } from '../components/TrainingHistory';
import {
  Alert,
  Card,
  backLinkClass,
  buttonClass,
  linkClass,
  secondaryButtonClass,
} from '../components/ui';
import { formatLevel, formatScore, formatTrainedOn, scoreDescription } from '../lib/trainingFormat';
import { originFrom, originState } from '../lib/navigation';
import { getTrainingLog } from '../services/trainingLogs';

// Ficha de una sesión de entrenamiento (/app/historial/:logId).
export const TrainingLogDetailPage = () => {
  const { logId = '' } = useParams();
  const navigate = useNavigate();
  const { state, reload } = useRemote(() => getTrainingLog(logId), logId);
  // Si se llegó desde la ficha de una mascota o de un ejercicio, se vuelve a ella.
  const from = originFrom(useLocation().state);
  const backTo = from ?? '/app/historial';

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to={backTo} className={backLinkClass}>
        {from === undefined ? '← Historial' : '← Volver'}
      </Link>

      {state.status === 'loading' && (
        <p className="py-10 text-center text-slate-600" role="status">
          Cargando la sesión…
        </p>
      )}

      {state.status === 'not_found' && (
        <Card>
          <h1 className="text-xl font-semibold">Sesión no encontrada</h1>
          <p className="mt-2 text-slate-600">Esta sesión no existe o ya se ha eliminado.</p>
          <Link to="/app/historial" className={`${buttonClass} mt-4`}>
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
        <>
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold tracking-tight">Sesión de entrenamiento</h1>
                <p className="mt-1 text-slate-600">{formatTrainedOn(state.data.trainedOn)}</p>
              </div>
              <Link
                to={`/app/historial/${state.data.id}/editar`}
                state={originState(from)}
                className={secondaryButtonClass}
              >
                Editar
              </Link>
            </div>

            <dl className="mt-6 grid gap-5 sm:grid-cols-2">
              <div>
                <dt className="text-sm font-medium text-slate-500">Mascota</dt>
                <dd className="mt-1">
                  <Link to={`/app/mascotas/${state.data.petId}`} className={linkClass}>
                    {state.data.petName}
                  </Link>
                </dd>
              </div>
              <div>
                <dt className="text-sm font-medium text-slate-500">Ejercicio</dt>
                <dd className="mt-1">
                  <Link to={`/app/ejercicios/${state.data.exerciseId}`} className={linkClass}>
                    {state.data.exerciseName}
                  </Link>
                </dd>
              </div>
              <div>
                <dt className="text-sm font-medium text-slate-500">Turno</dt>
                <dd className="mt-1">
                  <LogShiftBadge shift={state.data.shift} />
                </dd>
              </div>
              <div>
                <dt className="text-sm font-medium text-slate-500">Nivel</dt>
                <dd className="mt-1">{formatLevel(state.data)}</dd>
              </div>
              <div>
                <dt className="text-sm font-medium text-slate-500">Puntuación</dt>
                <dd className="mt-1">
                  <span className="font-semibold">{formatScore(state.data.score)}</span> —{' '}
                  {scoreDescription(state.data.score)}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-sm font-medium text-slate-500">Observaciones</dt>
                <dd
                  className={`mt-1 whitespace-pre-wrap break-words ${
                    state.data.notes === null ? 'text-slate-400' : 'text-slate-900'
                  }`}
                >
                  {state.data.notes ?? 'Sin observaciones'}
                </dd>
              </div>
            </dl>
          </Card>

          <div className="-ml-3">
            <DeleteLog log={state.data} onDeleted={() => navigate(backTo, { replace: true })} />
          </div>
        </>
      )}
    </div>
  );
};
