import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  TRAINING_SHIFTS,
  TRAINING_SHIFT_LABELS,
  type TrainingLog,
  type TrainingShift,
} from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { useRemote } from '../auth/useRemote';
import { usePetsAndExercises } from '../auth/usePetsAndExercises';
import {
  describeLog,
  formatLevel,
  formatScore,
  formatTrainedOn,
  scoreDescription,
} from '../lib/trainingFormat';
import { originState } from '../lib/navigation';
import {
  deleteTrainingLog,
  listTrainingLogs,
  type TrainingLogFilters,
  type TrainingLogPage,
} from '../services/trainingLogs';
import { LogShiftBadge } from './ShiftBadge';
import { Alert, SelectField, TextField, rowActionClass, secondaryButtonClass } from './ui';

// Historial de sesiones de entrenamiento: listado paginado ("Cargar más") con las acciones de ver,
// editar y eliminar. Se usa en /app/historial (con filtros), en la ficha de una mascota
// (`petId` fijo) y en la ficha de un ejercicio (`exerciseId` fijo). Nunca muestra datos de sesiones
// inexistentes: sin sesiones, un estado vacío (no ceros).

interface TrainingHistoryProps {
  petId?: string;
  exerciseId?: string;
  // Muestra los filtros por mascota, ejercicio y fechas.
  showFilters?: boolean;
  // Texto del estado vacío cuando no hay sesiones.
  emptyText?: string;
  // Ruta de la página que muestra este historial (ficha de mascota o de ejercicio): «Ver» y «Editar»
  // la llevan como origen para volver a ella.
  returnTo?: string;
}

interface Filters {
  petId: string;
  exerciseId: string;
  shift: TrainingShift | '';
  from: string;
  to: string;
}

const NO_FILTERS: Filters = { petId: '', exerciseId: '', shift: '', from: '', to: '' };

const hasFilters = (filters: Filters): boolean =>
  filters.petId !== '' ||
  filters.exerciseId !== '' ||
  filters.shift !== '' ||
  filters.from !== '' ||
  filters.to !== '';

const FiltersBar = ({
  filters,
  onChange,
}: {
  filters: Filters;
  onChange: (filters: Filters) => void;
}) => {
  const { pets, exercises } = usePetsAndExercises();
  const petOptions = pets.status === 'ready' ? pets.data : [];
  const exerciseOptions = exercises.status === 'ready' ? exercises.data : [];
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  const active = hasFilters(filters);

  return (
    <form
      aria-label="Filtros del historial"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5"
      onSubmit={(event) => event.preventDefault()}
    >
      <SelectField
        id="filter-pet"
        label="Mascota"
        value={filters.petId}
        onChange={(event) => set({ petId: event.target.value })}
      >
        <option value="">Todas</option>
        {petOptions.map((pet) => (
          <option key={pet.id} value={pet.id}>
            {pet.name}
          </option>
        ))}
      </SelectField>
      <SelectField
        id="filter-exercise"
        label="Ejercicio"
        value={filters.exerciseId}
        onChange={(event) => set({ exerciseId: event.target.value })}
      >
        <option value="">Todos</option>
        {exerciseOptions.map((exercise) => (
          <option key={exercise.id} value={exercise.id}>
            {exercise.name}
          </option>
        ))}
      </SelectField>
      <SelectField
        id="filter-shift"
        label="Turno"
        value={filters.shift}
        onChange={(event) =>
          set({ shift: TRAINING_SHIFTS.find((shift) => shift === event.target.value) ?? '' })
        }
      >
        <option value="">Todos</option>
        {TRAINING_SHIFTS.map((shift) => (
          <option key={shift} value={shift}>
            {TRAINING_SHIFT_LABELS[shift]}
          </option>
        ))}
      </SelectField>
      {/* Desde y Hasta, lado a lado cuando caben (≥ 360 px) para que los filtros ocupen menos alto. */}
      <div className="grid gap-4 min-[360px]:grid-cols-2 sm:contents">
        <TextField
          id="filter-from"
          label="Desde"
          type="date"
          value={filters.from}
          onChange={(event) => set({ from: event.target.value })}
        />
        <TextField
          id="filter-to"
          label="Hasta"
          type="date"
          value={filters.to}
          onChange={(event) => set({ to: event.target.value })}
        />
      </div>
      <div className="sm:col-span-2 lg:col-span-5">
        <button
          type="button"
          disabled={!active}
          onClick={() => onChange(NO_FILTERS)}
          className={secondaryButtonClass}
        >
          Limpiar filtros
        </button>
      </div>
    </form>
  );
};

type DeleteState = 'idle' | 'confirming' | 'deleting' | 'error';

// Eliminación de una sesión, con confirmación que la identifica.
export const DeleteLog = ({ log, onDeleted }: { log: TrainingLog; onDeleted: () => void }) => {
  const { state, refresh } = useAuth();
  const [deleteState, setDeleteState] = useState<DeleteState>('idle');
  const titleId = `delete-log-${log.id}`;

  const confirmDelete = async () => {
    if (state.status !== 'authenticated') return;
    setDeleteState('deleting');
    const outcome = await deleteTrainingLog(state.session.csrfToken, log.id);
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
      <button
        type="button"
        onClick={() => setDeleteState('confirming')}
        className={`${rowActionClass} text-red-700 hover:bg-red-50 hover:text-red-900`}
      >
        Eliminar<span className="sr-only"> la sesión {describeLog(log)}</span>
      </button>
    );
  }
  return (
    <div
      role="alertdialog"
      aria-labelledby={titleId}
      className="mt-2 ml-3 w-[calc(100%-0.75rem)] rounded-xl border border-red-200 bg-red-50 p-4"
    >
      <p id={titleId} className="font-semibold text-red-900">
        ¿Eliminar la sesión de {log.petName} con «{log.exerciseName}» del{' '}
        {formatTrainedOn(log.trainedOn)}?
      </p>
      <p className="mt-1 text-sm text-red-900">Esta acción no se puede deshacer.</p>
      {deleteState === 'error' && (
        <div className="mt-3">
          <Alert tone="error">No hemos podido eliminar la sesión. Inténtalo de nuevo.</Alert>
        </div>
      )}
      <div className="mt-3 flex flex-col-reverse gap-3 sm:flex-row">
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
          {deleteState === 'deleting' ? 'Eliminando…' : 'Sí, eliminar sesión'}
        </button>
      </div>
    </div>
  );
};

const LogItem = ({
  log,
  showPet,
  showExercise,
  returnTo,
  onDeleted,
}: {
  log: TrainingLog;
  showPet: boolean;
  showExercise: boolean;
  returnTo: string | undefined;
  onDeleted: () => void;
}) => (
  <li className="rounded-2xl border border-line bg-surface p-4 shadow-sm sm:p-5">
    {/* Una sola columna en móvil, una fila por dato, siempre en el mismo orden:
        fecha y turno · ejercicio y nivel · puntuación (a la derecha) · descripción (a la izquierda).
        Desde `sm` pasa a dos columnas: los datos a la izquierda y la puntuación a la derecha. La puntuación
        ocupa su propia fila o columna, así que su posición no depende de la longitud de ningún texto. */}
    <div className="grid grid-cols-1 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-6">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-ink sm:col-start-1 sm:row-start-1">
        <time dateTime={log.trainedOn}>{formatTrainedOn(log.trainedOn)}</time>
        <LogShiftBadge shift={log.shift} />
      </p>
      <p className="text-sm break-words text-ink-muted sm:col-start-1 sm:row-start-2">
        {[showPet ? log.petName : null, showExercise ? log.exerciseName : null, formatLevel(log)]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <p className="mt-2 text-right text-lg font-bold text-ink tabular-nums sm:col-start-2 sm:row-start-1 sm:mt-0">
        {formatScore(log.score)}
      </p>
      <p className="text-sm text-ink-muted sm:col-start-2 sm:row-start-2 sm:text-right">
        {scoreDescription(log.score)}
      </p>
    </div>
    {log.notes !== null && (
      <p className="mt-3 text-sm break-words whitespace-pre-wrap text-ink">{log.notes}</p>
    )}
    {/* Acciones: tres zonas táctiles de al menos 44 × 44 px, con el mismo hueco. El divisor ocupa todo el
        ancho de la tarjeta; el margen negativo de la fila solo alinea el texto de «Ver» con el resto. */}
    <div className="mt-3 -mb-2 border-t border-line pt-1">
      <div className="-ml-3 flex flex-wrap items-center gap-x-1">
        <Link
          to={`/app/historial/${log.id}`}
          state={originState(returnTo)}
          className={`${rowActionClass} text-ink hover:bg-canvas`}
        >
          Ver<span className="sr-only"> la sesión {describeLog(log)}</span>
        </Link>
        <Link
          to={`/app/historial/${log.id}/editar`}
          state={originState(returnTo)}
          className={`${rowActionClass} text-ink hover:bg-canvas`}
        >
          Editar<span className="sr-only"> la sesión {describeLog(log)}</span>
        </Link>
        <DeleteLog log={log} onDeleted={onDeleted} />
      </div>
    </div>
  </li>
);

export const TrainingHistory = ({
  petId,
  exerciseId,
  showFilters = false,
  emptyText = 'Todavía no hay sesiones registradas.',
  returnTo,
}: TrainingHistoryProps) => {
  const { refresh } = useAuth();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  // Cambia al eliminar una sesión: la lista se vuelve a cargar desde la primera página.
  const [version, setVersion] = useState(0);
  const [more, setMore] = useState<{
    key: string;
    logs: TrainingLog[];
    nextCursor: string | null;
    loading: boolean;
    failed: boolean;
  } | null>(null);

  const effective: TrainingLogFilters = {
    ...(petId !== undefined ? { petId } : filters.petId !== '' ? { petId: filters.petId } : {}),
    ...(exerciseId !== undefined
      ? { exerciseId }
      : filters.exerciseId !== ''
        ? { exerciseId: filters.exerciseId }
        : {}),
    ...(filters.shift !== '' ? { shift: filters.shift } : {}),
    ...(filters.from !== '' ? { from: filters.from } : {}),
    ...(filters.to !== '' ? { to: filters.to } : {}),
  };
  const invalidRange = filters.from !== '' && filters.to !== '' && filters.from > filters.to;
  const key = `${JSON.stringify(effective)}|${version}`;

  const { state, reload } = useRemote<TrainingLogPage>(
    async () =>
      invalidRange
        ? { kind: 'ok', data: { trainingLogs: [], nextCursor: null } }
        : listTrainingLogs(effective),
    key,
  );

  const extra = more !== null && more.key === key ? more : null;
  const firstPage = state.status === 'ready' ? state.data : null;
  const logs = [...(firstPage?.trainingLogs ?? []), ...(extra?.logs ?? [])];
  const nextCursor = extra ? extra.nextCursor : (firstPage?.nextCursor ?? null);

  const loadMore = async () => {
    if (nextCursor === null) return;
    setMore({
      key,
      logs: extra?.logs ?? [],
      nextCursor,
      loading: true,
      failed: false,
    });
    const outcome = await listTrainingLogs({ ...effective, cursor: nextCursor });
    if (outcome.kind === 'ok') {
      setMore({
        key,
        logs: [...(extra?.logs ?? []), ...outcome.data.trainingLogs],
        nextCursor: outcome.data.nextCursor,
        loading: false,
        failed: false,
      });
    } else if (outcome.kind === 'unauthenticated') {
      refresh();
    } else {
      setMore({ key, logs: extra?.logs ?? [], nextCursor, loading: false, failed: true });
    }
  };

  const filtered = hasFilters(filters);

  return (
    <div className="space-y-4">
      {showFilters && <FiltersBar filters={filters} onChange={setFilters} />}

      {invalidRange && (
        <Alert tone="error">La fecha «Desde» no puede ser posterior a la fecha «Hasta».</Alert>
      )}

      {!invalidRange && state.status === 'loading' && (
        <p className="py-6 text-center text-slate-600" role="status">
          Cargando las sesiones…
        </p>
      )}

      {!invalidRange && state.status === 'not_found' && (
        <Alert tone="info">
          La mascota o el ejercicio del filtro ya no existe. Cambia los filtros para continuar.
        </Alert>
      )}

      {!invalidRange && state.status === 'error' && (
        <div className="space-y-3">
          <Alert tone="error">No hemos podido cargar las sesiones. Inténtalo de nuevo.</Alert>
          <button type="button" onClick={reload} className={secondaryButtonClass}>
            Reintentar
          </button>
        </div>
      )}

      {!invalidRange && state.status === 'ready' && logs.length === 0 && (
        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-slate-600">
          {filtered ? 'Ninguna sesión coincide con los filtros seleccionados.' : emptyText}
        </p>
      )}

      {!invalidRange && state.status === 'ready' && logs.length > 0 && (
        <>
          <ul aria-label="Lista de sesiones" className="space-y-3">
            {logs.map((log) => (
              <LogItem
                key={log.id}
                log={log}
                showPet={petId === undefined}
                showExercise={exerciseId === undefined}
                returnTo={returnTo}
                onDeleted={() => setVersion((value) => value + 1)}
              />
            ))}
          </ul>
          {extra?.failed && (
            <Alert tone="error">No hemos podido cargar más sesiones. Inténtalo de nuevo.</Alert>
          )}
          {nextCursor !== null && (
            <div className="text-center">
              <button
                type="button"
                disabled={extra?.loading === true}
                onClick={() => void loadMore()}
                className={secondaryButtonClass}
              >
                {extra?.loading ? 'Cargando…' : 'Cargar más sesiones'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
