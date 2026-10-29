import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { Exercise } from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { useRemote } from '../auth/useRemote';
import { CategoryBadge, ScopeBadge } from '../components/ExerciseBadges';
import { TrainingHistory } from '../components/TrainingHistory';
import { Alert, Card, buttonClass, secondaryButtonClass } from '../components/ui';
import { DIFFICULTY_LABELS } from '../lib/exerciseFormat';
import { deleteExercise, getExercise } from '../services/exercises';

type DeleteState = 'idle' | 'confirming' | 'deleting' | 'error' | 'in_use';

// Eliminación de un ejercicio PERSONALIZADO, con confirmación. Los predefinidos no la muestran.
const DeletePanel = ({ exercise }: { exercise: Exercise }) => {
  const { state, refresh } = useAuth();
  const navigate = useNavigate();
  const [deleteState, setDeleteState] = useState<DeleteState>('idle');

  const confirmDelete = async () => {
    if (state.status !== 'authenticated') return;
    setDeleteState('deleting');
    const outcome = await deleteExercise(state.session.csrfToken, exercise.id);
    if (outcome.kind === 'ok' || outcome.kind === 'not_found') {
      navigate('/app/ejercicios', { replace: true });
    } else if (outcome.kind === 'unauthenticated') {
      refresh();
    } else if (outcome.kind === 'conflict') {
      setDeleteState('in_use');
    } else {
      setDeleteState('error');
    }
  };

  if (deleteState === 'idle') {
    return (
      <button
        type="button"
        onClick={() => setDeleteState('confirming')}
        className="inline-flex items-center justify-center rounded-lg border border-red-300 bg-white px-4 py-2.5 font-semibold text-red-700 transition hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
      >
        Eliminar ejercicio
      </button>
    );
  }

  return (
    <div
      role="alertdialog"
      aria-labelledby="delete-title"
      aria-describedby="delete-description"
      className="rounded-xl border border-red-200 bg-red-50 p-4"
    >
      <h2 id="delete-title" className="font-semibold text-red-900">
        ¿Eliminar «{exercise.name}»?
      </h2>
      <p id="delete-description" className="mt-1 text-sm text-red-900">
        Se borrarán el ejercicio y todos sus niveles de forma permanente. Esta acción no se puede
        deshacer.
      </p>
      {deleteState === 'error' && (
        <div className="mt-3">
          <Alert tone="error">No hemos podido eliminar el ejercicio. Inténtalo de nuevo.</Alert>
        </div>
      )}
      {deleteState === 'in_use' && (
        <div className="mt-3">
          <Alert tone="error">
            No se puede eliminar este ejercicio porque tiene sesiones de entrenamiento registradas.
            Elimina antes esas sesiones desde el historial.
          </Alert>
        </div>
      )}
      <div className="mt-4 flex flex-col-reverse gap-3 sm:flex-row">
        <button
          type="button"
          autoFocus
          disabled={deleteState === 'deleting'}
          onClick={() => setDeleteState('idle')}
          className={secondaryButtonClass}
        >
          Cancelar
        </button>
        <button
          type="button"
          disabled={deleteState === 'deleting'}
          onClick={() => void confirmDelete()}
          className="inline-flex items-center justify-center rounded-lg bg-red-700 px-4 py-2.5 font-semibold text-white transition hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {deleteState === 'deleting' ? 'Eliminando…' : 'Sí, eliminar'}
        </button>
      </div>
    </div>
  );
};

export const ExerciseDetailPage = () => {
  const { exerciseId = '' } = useParams();
  const { state, reload } = useRemote(() => getExercise(exerciseId), exerciseId);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link
        to="/app/ejercicios"
        className="text-sm font-medium text-slate-600 hover:text-slate-900"
      >
        ← Ejercicios
      </Link>

      {state.status === 'loading' && (
        <p className="py-10 text-center text-slate-600" role="status">
          Cargando el ejercicio…
        </p>
      )}

      {state.status === 'not_found' && (
        <Card>
          <h1 className="text-xl font-semibold">Ejercicio no encontrado</h1>
          <p className="mt-2 text-slate-600">Este ejercicio no existe o ya se ha eliminado.</p>
          <Link to="/app/ejercicios" className={`${buttonClass} mt-4`}>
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

      {state.status === 'ready' && (
        <>
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <ScopeBadge scope={state.data.scope} />
                  <CategoryBadge category={state.data.category} />
                </div>
                <h1 className="text-2xl font-bold tracking-tight">{state.data.name}</h1>
              </div>
              {state.data.scope === 'custom' && (
                <Link
                  to={`/app/ejercicios/${state.data.id}/editar`}
                  className={secondaryButtonClass}
                >
                  Editar
                </Link>
              )}
            </div>
            {state.data.description !== null && (
              <p className="mt-4 whitespace-pre-wrap break-words text-slate-700">
                {state.data.description}
              </p>
            )}
            {state.data.scope === 'global' && (
              <p className="mt-4 text-sm text-slate-500">
                Es un ejercicio predefinido: está disponible para todos y no se puede editar ni
                eliminar.
              </p>
            )}
          </Card>

          <div className="space-y-4">
            <h2 className="text-lg font-semibold">Niveles</h2>
            <p className="text-sm text-slate-600">
              Avanza al siguiente nivel solo cuando tu perro cumpla el criterio del anterior de
              forma estable. Cumplirlo en un lugar no significa que lo domine en todos los
              contextos.
            </p>
            {state.data.levels.map((level) => (
              <section
                key={level.id}
                aria-labelledby={`level-${level.id}`}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <h3 id={`level-${level.id}`} className="font-semibold">
                  Nivel {DIFFICULTY_LABELS[level.difficulty].toLowerCase()}
                </h3>
                <dl className="mt-3 space-y-4">
                  <div>
                    <dt className="text-sm font-medium text-slate-500">Instrucciones</dt>
                    <dd className="mt-1 whitespace-pre-wrap break-words">{level.instructions}</dd>
                  </div>
                  <div>
                    <dt className="text-sm font-medium text-slate-500">
                      Objetivo y criterio de éxito
                    </dt>
                    <dd className="mt-1 whitespace-pre-wrap break-words">
                      {level.successCriteria}
                    </dd>
                  </div>
                </dl>
              </section>
            ))}
          </div>

          <section aria-labelledby="exercise-history-title" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="exercise-history-title" className="text-lg font-semibold">
                Historial de entrenamientos
              </h2>
              <Link
                to={`/app/historial/nueva?ejercicio=${encodeURIComponent(state.data.id)}`}
                className={buttonClass}
              >
                Registrar sesión
              </Link>
            </div>
            <TrainingHistory
              exerciseId={state.data.id}
              returnTo={`/app/ejercicios/${state.data.id}`}
              emptyText="Todavía no has registrado ninguna sesión de este ejercicio."
            />
          </section>

          {state.data.scope === 'custom' && <DeletePanel exercise={state.data} />}
        </>
      )}
    </div>
  );
};
