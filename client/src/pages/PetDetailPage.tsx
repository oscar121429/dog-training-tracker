import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { Pet } from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { useRemote } from '../auth/useRemote';
import { Icon } from '../components/icons';
import { TrainingHistory } from '../components/TrainingHistory';
import { Alert, Card, buttonClass, secondaryButtonClass } from '../components/ui';
import { formatBirthDate, formatSex, formatWeight } from '../lib/petFormat';
import { deletePet, getPet } from '../services/pets';

const NOT_SET = 'No indicado';

const Detail = ({ label, value }: { label: string; value: string | null }) => (
  <div>
    <dt className="text-sm font-medium text-slate-500">{label}</dt>
    <dd className={value === null ? 'mt-1 text-slate-400' : 'mt-1 text-slate-900'}>
      {value ?? NOT_SET}
    </dd>
  </div>
);

type DeleteState = 'idle' | 'confirming' | 'deleting' | 'error';

const DeletePanel = ({ pet }: { pet: Pet }) => {
  const { state, refresh } = useAuth();
  const navigate = useNavigate();
  const [deleteState, setDeleteState] = useState<DeleteState>('idle');

  const confirmDelete = async () => {
    if (state.status !== 'authenticated') return;
    setDeleteState('deleting');
    const outcome = await deletePet(state.session.csrfToken, pet.id);
    if (outcome.kind === 'ok' || outcome.kind === 'not_found') {
      navigate('/app/mascotas', { replace: true });
    } else if (outcome.kind === 'unauthenticated') {
      refresh();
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
        Eliminar mascota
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
        ¿Eliminar a {pet.name}?
      </h2>
      <p id="delete-description" className="mt-1 text-sm text-red-900">
        Se borrarán sus datos de forma permanente y también todo su historial de entrenamientos.
        Esta acción no se puede deshacer.
      </p>
      {deleteState === 'error' && (
        <div className="mt-3">
          <Alert tone="error">No hemos podido eliminar la mascota. Inténtalo de nuevo.</Alert>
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

export const PetDetailPage = () => {
  const { petId = '' } = useParams();
  const { state, reload } = useRemote(() => getPet(petId), petId);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to="/app/mascotas" className="text-sm font-medium text-slate-600 hover:text-slate-900">
        ← Mis mascotas
      </Link>

      {state.status === 'loading' && (
        <p className="py-10 text-center text-slate-600" role="status">
          Cargando la mascota…
        </p>
      )}

      {state.status === 'not_found' && (
        <Card>
          <h1 className="text-xl font-semibold">Mascota no encontrada</h1>
          <p className="mt-2 text-slate-600">Esta mascota no existe o ya se ha eliminado.</p>
          <Link to="/app/mascotas" className={`${buttonClass} mt-4`}>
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
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-4">
                <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-emerald-700">
                  <Icon name="paw" className="size-7" />
                </span>
                <h1 className="truncate text-2xl font-bold tracking-tight">{state.data.name}</h1>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  to={`/app/entrenar/${encodeURIComponent(state.data.id)}`}
                  className={buttonClass}
                >
                  Entrenar
                </Link>
                <Link to={`/app/mascotas/${state.data.id}/plan`} className={secondaryButtonClass}>
                  Editar plan
                </Link>
                <Link to={`/app/mascotas/${state.data.id}/editar`} className={secondaryButtonClass}>
                  Editar
                </Link>
              </div>
            </div>

            <dl className="mt-6 grid gap-5 sm:grid-cols-2">
              <Detail label="Raza" value={state.data.breed} />
              <Detail label="Sexo" value={formatSex(state.data.sex)} />
              <Detail label="Fecha de nacimiento" value={formatBirthDate(state.data.birthDate)} />
              <Detail label="Peso" value={formatWeight(state.data.weightKg)} />
              <div className="sm:col-span-2">
                <dt className="text-sm font-medium text-slate-500">Observaciones</dt>
                <dd
                  className={`mt-1 whitespace-pre-wrap break-words ${
                    state.data.notes === null ? 'text-slate-400' : 'text-slate-900'
                  }`}
                >
                  {state.data.notes ?? NOT_SET}
                </dd>
              </div>
            </dl>
          </Card>

          <section aria-labelledby="pet-history-title" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="pet-history-title" className="text-lg font-semibold">
                Historial de entrenamientos
              </h2>
              <Link
                to={`/app/historial/nueva?mascota=${encodeURIComponent(state.data.id)}`}
                className={buttonClass}
              >
                Registrar sesión
              </Link>
            </div>
            <TrainingHistory
              petId={state.data.id}
              returnTo={`/app/mascotas/${state.data.id}`}
              emptyText={`Todavía no has registrado ninguna sesión de ${state.data.name}.`}
            />
          </section>

          <DeletePanel pet={state.data} />
        </>
      )}
    </div>
  );
};
