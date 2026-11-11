import { useMemo, useState, type ReactNode } from 'react';
import type { Exercise } from '@dog-training/shared';
import { useRemote } from '../auth/useRemote';
import { AverageBadge } from '../components/Badge';
import { Button, ButtonLink } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Icon } from '../components/icons';
import { LoadingState, Skeleton } from '../components/Loading';
import { PageHeader } from '../components/PageHeader';
import { PetAvatar } from '../components/PetAvatar';
import { ScoreChart, ScoreTable } from '../components/stats/ScoreChart';
import { WeeklySummary } from '../components/stats/WeeklySummary';
import { Alert, SelectField } from '../components/ui';
import {
  DEFAULT_STATS_PERIOD,
  STATS_PERIODS,
  formatShortDate,
  statsRangeFor,
  summarizeStats,
} from '../lib/statsFormat';
import { useActivePet } from '../pets/ActivePet';
import { listExercises } from '../services/exercises';
import { getPetStats } from '../services/stats';

// Estadísticas (/app/estadisticas): evolución de las puntuaciones y resumen semanal de la mascota activa, a
// partir de sus registros reales. La mascota se elige en la cabecera (pets/ActivePet.tsx); aquí, ejercicio y
// periodo. Sin ejercicio, la media diaria de toda la mascota; con ejercicio, solo sus puntuaciones. Los
// días sin registros no cuentan como 0. Los cálculos y el contrato de la API no han cambiado: esta pantalla
// solo los presenta.

const Panel = ({ children, label }: { children: ReactNode; label: string }) => (
  <section
    aria-label={label}
    className="rounded-2xl border border-line bg-surface p-5 shadow-sm sm:p-6"
  >
    {children}
  </section>
);

interface ViewProps {
  petId: string;
  exerciseId: string;
  subject: string;
  from: string;
  to: string;
}

// Carga y muestra las estadísticas. Se monta con `key` de la selección: cambiar mascota, ejercicio o
// periodo vuelve a cargar con su estado de «cargando».
const StatsView = ({ petId, exerciseId, subject, from, to }: ViewProps) => {
  const { state, reload } = useRemote(
    () => getPetStats(petId, { from, to, exerciseId: exerciseId === '' ? undefined : exerciseId }),
    `${petId}|${exerciseId}|${from}|${to}`,
  );

  if (state.status === 'loading') {
    return (
      <div className="space-y-4">
        <LoadingState label="Cargando estadísticas…" />
        <Skeleton className="h-72 w-full rounded-2xl" />
      </div>
    );
  }
  if (state.status !== 'ready') {
    return (
      <div className="space-y-4">
        <Alert tone="error">No hemos podido cargar las estadísticas. Inténtalo de nuevo.</Alert>
        <Button variant="secondary" onClick={reload}>
          Reintentar
        </Button>
      </div>
    );
  }

  const { series, weeks } = state.data;
  if (series.length === 0) {
    return (
      <EmptyState
        icon="chart"
        titleId="stats-empty-title"
        title="No hay puntuaciones en este periodo"
        description={`Del ${formatShortDate(from, true)} al ${formatShortDate(to, true)} no hay puntuaciones registradas para ${subject}. Prueba con otro periodo u otro ejercicio.`}
      />
    );
  }

  const { scores, days, average } = summarizeStats(state.data);

  return (
    <>
      <section aria-label="Resumen del periodo">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
            <dt className="text-xs font-medium text-ink-muted sm:text-sm">Puntuaciones</dt>
            <dd className="mt-1 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              {scores}
            </dd>
          </div>
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
            <dt className="text-xs font-medium text-ink-muted sm:text-sm">Días con actividad</dt>
            <dd className="mt-1 text-2xl font-bold tracking-tight text-ink sm:text-3xl">{days}</dd>
          </div>
          <div className="col-span-2 rounded-2xl border border-line bg-surface p-4 shadow-sm sm:col-span-1">
            <dt className="text-xs font-medium text-ink-muted sm:text-sm">Media del periodo</dt>
            <dd className="mt-2">{average !== null && <AverageBadge average={average} large />}</dd>
          </div>
        </dl>
      </section>

      <Panel label="Evolución de las puntuaciones">
        <h2 className="text-lg font-semibold text-ink">Evolución de las puntuaciones</h2>
        <p className="mt-1 text-sm text-ink-muted">
          {exerciseId === '' ? 'Media diaria de ' : 'Puntuación de '}
          {subject}, de 0 a 4. Los días sin registros quedan en blanco.
        </p>
        <div className="mt-4">
          <ScoreChart points={series} from={from} to={to} subject={subject} />
        </div>
        <div className="mt-4">
          <ScoreTable points={series} subject={subject} />
        </div>
      </Panel>

      <Panel label="Resumen semanal">
        <h2 className="text-lg font-semibold text-ink">Resumen semanal</h2>
        <p className="mt-1 text-sm text-ink-muted">
          De lunes a domingo. La primera y la última semana pueden estar incompletas: solo cuentan
          las puntuaciones del periodo elegido.
        </p>
        <div className="mt-4">
          <WeeklySummary weeks={weeks} />
        </div>
      </Panel>
    </>
  );
};

const exerciseLabel = (exercise: Exercise): string =>
  exercise.scope === 'custom' ? `${exercise.name} (propio)` : exercise.name;

export const StatsPage = () => {
  // La mascota es la activa del marco (se cambia en la cabecera); aquí solo se elige ejercicio y periodo.
  const { pets, activePet: pet, reload: reloadPets } = useActivePet();
  const exercises = useRemote(listExercises, 'exercises');
  const state =
    pets.status === 'loading' || exercises.state.status === 'loading'
      ? ({ status: 'loading' } as const)
      : pets.status !== 'ready' || exercises.state.status !== 'ready'
        ? ({ status: 'error' } as const)
        : ({ status: 'ready' } as const);
  const reload = () => {
    reloadPets();
    exercises.reload();
  };
  const [exerciseId, setExerciseId] = useState('');
  const [periodValue, setPeriodValue] = useState(DEFAULT_STATS_PERIOD.value);

  const period = STATS_PERIODS.find((item) => item.value === periodValue) ?? DEFAULT_STATS_PERIOD;
  const { from, to } = useMemo(() => statsRangeFor(period), [period]);

  const exerciseList = exercises.state.status === 'ready' ? exercises.state.data : null;
  const sortedExercises = useMemo(
    () =>
      exerciseList ? [...exerciseList].sort((a, b) => a.name.localeCompare(b.name, 'es')) : [],
    [exerciseList],
  );

  const exercise = sortedExercises.find((item) => item.id === exerciseId);
  const selectedExerciseId = exercise?.id ?? '';
  const subject = pet
    ? exercise === undefined
      ? `${pet.name} (todos los ejercicios)`
      : `${pet.name} · ${exercise.name}`
    : '';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Estadísticas"
        description="Cómo evolucionan las puntuaciones de tu mascota. Se calculan solo con los registros existentes: un día sin registros no cuenta como 0."
      />

      {state.status === 'loading' && <LoadingState label="Cargando tus mascotas…" />}

      {state.status === 'error' && (
        <div className="space-y-4">
          <Alert tone="error">No hemos podido cargar tus datos. Inténtalo de nuevo.</Alert>
          <Button variant="secondary" onClick={reload}>
            Reintentar
          </Button>
        </div>
      )}

      {state.status === 'ready' && !pet && (
        <EmptyState
          icon="paw"
          titleId="no-pets-stats"
          title="Aún no tienes mascotas"
          description="Añade a tu perro y registra su entrenamiento para ver sus estadísticas."
          action={
            <ButtonLink to="/app/mascotas/nueva" leading={<Icon name="plus" className="size-4" />}>
              Añadir mi primera mascota
            </ButtonLink>
          }
        />
      )}

      {pet && (
        <>
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm sm:p-5">
            <div className="flex items-center gap-3">
              <PetAvatar name={pet.name} photoUrl={pet.photoUrl} size="md" />
              <div className="min-w-0">
                <p className="truncate font-semibold text-ink">{pet.name}</p>
                <p className="text-sm text-ink-muted">Cambia de mascota en la cabecera.</p>
              </div>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <SelectField
                id="stats-exercise"
                label="Ejercicio"
                value={selectedExerciseId}
                onChange={(event) => setExerciseId(event.target.value)}
              >
                <option value="">Todos los ejercicios</option>
                {sortedExercises.map((item) => (
                  <option key={item.id} value={item.id}>
                    {exerciseLabel(item)}
                  </option>
                ))}
              </SelectField>
              <SelectField
                id="stats-period"
                label="Periodo"
                value={period.value}
                onChange={(event) => setPeriodValue(event.target.value)}
              >
                {STATS_PERIODS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </SelectField>
            </div>
          </div>

          <StatsView
            key={`${pet.id}|${selectedExerciseId}|${from}|${to}`}
            petId={pet.id}
            exerciseId={selectedExerciseId}
            subject={subject}
            from={from}
            to={to}
          />
        </>
      )}
    </div>
  );
};
