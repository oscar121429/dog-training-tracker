import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Pet, TrainingStats } from '@dog-training/shared';
import { useRemote, type Remote } from '../auth/useRemote';
import { ScoreBadge, ScoreMeter } from '../components/Badge';
import { Button, ButtonLink } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Icon, type IconName } from '../components/icons';
import { LoadingState } from '../components/Loading';
import { PageHeader } from '../components/PageHeader';
import { PetAvatar } from '../components/PetAvatar';
import { LogShiftBadge } from '../components/ShiftBadge';
import { Alert, focusRingClass } from '../components/ui';
import { formatSex, formatWeight } from '../lib/petFormat';
import {
  DEFAULT_STATS_PERIOD,
  formatAverage,
  pluralize,
  statsRangeFor,
  summarizeStats,
} from '../lib/statsFormat';
import { formatTrainedOn } from '../lib/trainingFormat';
import { useActivePet, type PetsState } from '../pets/ActivePet';
import { getPetStats } from '../services/stats';
import { listTrainingLogs, type TrainingLogPage } from '../services/trainingLogs';

// Inicio de la zona privada. Solo se monta dentro de RequireAuth + AppShell, así que la sesión ya está
// confirmada. Todo sale de datos reales y de las APIs que ya existen, sin endpoints nuevos:
//  - Mascotas y mascota activa: las comparte el marco (pets/ActivePet.tsx, `GET /api/pets`); se elige en
//    la cabecera, no aquí.
//  - Actividad y progreso de la mascota activa (últimos 30 días): `GET /api/pets/:petId/stats` (la misma
//    API de «Estadísticas»; los totales salen de `summarizeStats`, el mismo cálculo que esa pantalla).
//  - Actividad reciente: `GET /api/training-logs?petId=…&limit=5` (el listado del Historial).
// Sin datos se muestra un estado vacío: la ausencia de puntuaciones nunca se presenta como un 0. La
// evolución detallada está en «Estadísticas».

const RECENT_LOGS = 5;
const PERIOD_TEXT = 'últimos 30 días';

const inlineLinkClass = `mt-1 -mb-1 inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-brand-800 underline underline-offset-2 hover:text-brand-900 ${focusRingClass}`;

const SummaryCard = ({
  icon,
  label,
  value,
  caption,
  extra,
  action,
}: {
  icon: IconName;
  label: string;
  // Sin valor: guion y "Sin datos".
  value?: string;
  caption: string;
  // Debajo del valor (p. ej. la barra de nivel de la media).
  extra?: ReactNode;
  action?: ReactNode;
}) => (
  <section
    aria-labelledby={`summary-${icon}`}
    className="rounded-2xl border border-line bg-surface p-4 shadow-sm sm:p-5"
  >
    <div className="flex items-center gap-2.5 sm:gap-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 sm:size-10">
        <Icon name={icon} />
      </span>
      <h2 id={`summary-${icon}`} className="text-sm font-medium text-ink-muted">
        {label}
      </h2>
    </div>
    {value === undefined ? (
      <p className="mt-3 text-3xl font-bold text-slate-300 sm:mt-4" aria-label="Sin datos">
        —
      </p>
    ) : (
      <p className="mt-3 text-3xl font-bold tracking-tight text-ink sm:mt-4 sm:text-4xl">{value}</p>
    )}
    {extra && <div className="mt-2">{extra}</div>}
    <p className="mt-1 text-sm text-ink-muted">{caption}</p>
    {action}
  </section>
);

const quickActionClass = `flex w-full items-center gap-3 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-left text-sm font-medium text-brand-900 transition hover:bg-brand-100 ${focusRingClass}`;

interface OverviewProps {
  pet: Pet | null;
  pets: PetsState;
  reloadPets: () => void;
  // Qué mostrar cuando no hay mascota (cargando, error o sin mascotas).
  noPetCaption: string;
  // null: no hay mascota elegida, no se ha pedido nada.
  stats: Remote<TrainingStats> | null;
  logs: Remote<TrainingLogPage> | null;
  reloadStats: () => void;
  reloadLogs: () => void;
}

const petsCaption = (pets: PetsState): string | null => {
  if (pets.status !== 'ready') return null;
  const count = pets.data.length;
  return count === 0
    ? 'Todavía no hay mascotas registradas.'
    : count === 1
      ? '1 mascota registrada.'
      : `${count} mascotas registradas.`;
};

// Tarjeta principal: la mascota activa, con su avatar provisional, sus datos y el acceso a «Entrenar».
const ActivePetCard = ({ pet, pets }: { pet: Pet; pets: PetsState }) => {
  const details = [pet.breed, formatSex(pet.sex), formatWeight(pet.weightKg)].filter(Boolean);
  const entrenar = `/app/entrenar/${encodeURIComponent(pet.id)}`;
  return (
    <section
      aria-labelledby="active-pet-title"
      className="rounded-2xl border border-line bg-surface p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-4 sm:gap-5">
          <PetAvatar name={pet.name} photoUrl={pet.photoUrl} size="xl" className="max-sm:size-16" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink-muted">Mascota activa</p>
            <h2
              id="active-pet-title"
              className="text-2xl font-bold tracking-tight break-words text-ink sm:text-3xl"
            >
              {pet.name}
            </h2>
            <p className="mt-0.5 line-clamp-2 break-words text-ink-muted">
              {details.length > 0 ? details.join(' · ') : 'Sin más datos'}
            </p>
            <p className="mt-1 text-sm text-ink-muted">
              {petsCaption(pets)}{' '}
              <Link
                to="/app/mascotas"
                className={`rounded-sm font-medium text-brand-800 underline underline-offset-2 ${focusRingClass}`}
              >
                Ver mis mascotas
              </Link>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink
            to={entrenar}
            size="lg"
            leading={<Icon name="activity" className="size-5" />}
            className="max-sm:flex-1"
          >
            Entrenar con {pet.name}
          </ButtonLink>
          <ButtonLink
            to={`/app/mascotas/${encodeURIComponent(pet.id)}`}
            variant="secondary"
            size="lg"
            className="max-sm:flex-1"
          >
            Ver ficha
          </ButtonLink>
        </div>
      </div>
    </section>
  );
};

const Overview = ({
  pet,
  pets,
  reloadPets,
  noPetCaption,
  stats,
  logs,
  reloadStats,
  reloadLogs,
}: OverviewProps) => {
  const summary = stats?.status === 'ready' ? summarizeStats(stats.data) : null;

  const activity = ((): { value?: string; caption: string } => {
    if (stats === null) return { caption: noPetCaption };
    if (stats.status === 'loading') return { caption: 'Cargando actividad…' };
    if (stats.status !== 'ready') return { caption: 'No hemos podido cargar la actividad.' };
    const scores = summary?.scores ?? 0;
    const days = summary?.days ?? 0;
    if (scores === 0) return { caption: `Sin puntuaciones en los ${PERIOD_TEXT}.` };
    return {
      value: String(scores),
      caption: `${scores === 1 ? 'puntuación' : 'puntuaciones'} en ${pluralize(days, 'día', 'días')} con actividad (${PERIOD_TEXT}).`,
    };
  })();

  const average = summary?.average ?? null;
  const progress = ((): { value?: string; caption: string } => {
    if (stats === null) return { caption: noPetCaption };
    if (stats.status === 'loading') return { caption: 'Cargando progreso…' };
    if (stats.status !== 'ready') return { caption: 'No hemos podido cargar el progreso.' };
    if (average === null) return { caption: `Sin datos de progreso en los ${PERIOD_TEXT}.` };
    return {
      value: `${formatAverage(average)} / 4`,
      caption: `Puntuación media de los ${PERIOD_TEXT}.`,
    };
  })();

  const recent = logs?.status === 'ready' ? logs.data.trainingLogs : [];
  const trainTo = pet ? `/app/entrenar/${encodeURIComponent(pet.id)}` : '/app/entrenar';

  return (
    <>
      {pets.status === 'loading' && <LoadingState label="Cargando tus mascotas…" />}
      {pets.status === 'error' && (
        <div className="space-y-3">
          <Alert tone="error">No hemos podido cargar tus mascotas.</Alert>
          <Button variant="secondary" size="sm" onClick={reloadPets}>
            Reintentar
          </Button>
        </div>
      )}
      {pets.status === 'ready' && pet === null && (
        <EmptyState
          icon="paw"
          titleId="no-pets-dashboard"
          title="Todavía no hay mascotas registradas."
          description="Añade a tu perro para empezar a seguir su entrenamiento."
          action={
            <ButtonLink to="/app/mascotas/nueva" leading={<Icon name="plus" className="size-4" />}>
              Añadir mi primera mascota
            </ButtonLink>
          }
        />
      )}
      {pet && <ActivePetCard pet={pet} pets={pets} />}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            <SummaryCard icon="activity" label="Actividad" {...activity} />
            <SummaryCard
              icon="trend"
              label="Progreso"
              {...progress}
              extra={
                average !== null ? (
                  <ScoreMeter average={average} label="Puntuación media de los últimos 30 días" />
                ) : undefined
              }
              action={
                <>
                  <Link to="/app/estadisticas" className={inlineLinkClass}>
                    Ver estadísticas
                  </Link>
                  {stats !== null && stats.status !== 'loading' && stats.status !== 'ready' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={reloadStats}
                      className="mt-3 block"
                    >
                      Reintentar progreso
                    </Button>
                  )}
                </>
              }
            />
          </div>

          <section
            aria-labelledby="recent-activity"
            className="rounded-2xl border border-line bg-surface shadow-sm"
          >
            <h2
              id="recent-activity"
              className="border-b border-line px-5 py-4 text-lg font-semibold text-ink"
            >
              Actividad reciente
            </h2>

            {logs === null && !(pets.status === 'loading') && (
              <EmptyState
                variant="inline"
                icon="activity"
                headingAs="p"
                title="Todavía no hay actividad"
                description={noPetCaption}
              />
            )}
            {logs === null && pets.status === 'loading' && <LoadingState label={noPetCaption} />}
            {logs?.status === 'loading' && <LoadingState label="Cargando actividad reciente…" />}
            {logs !== null && logs.status !== 'loading' && logs.status !== 'ready' && (
              <div className="space-y-4 px-5 py-6">
                <Alert tone="error">No hemos podido cargar la actividad reciente.</Alert>
                <Button variant="secondary" onClick={reloadLogs}>
                  Reintentar
                </Button>
              </div>
            )}
            {logs?.status === 'ready' && recent.length === 0 && (
              <EmptyState
                variant="inline"
                icon="activity"
                headingAs="p"
                title="Todavía no hay actividad"
                description={`Cuando registres entrenamientos de ${pet?.name ?? 'tu mascota'}, aquí verás los últimos ejercicios y sus puntuaciones.`}
                action={
                  pet ? (
                    <ButtonLink to={trainTo} variant="secondary">
                      Empezar a entrenar
                    </ButtonLink>
                  ) : undefined
                }
              />
            )}
            {logs?.status === 'ready' && recent.length > 0 && (
              <>
                <ul aria-label="Últimos entrenamientos" className="divide-y divide-line">
                  {recent.map((log) => (
                    <li
                      key={log.id}
                      className="flex items-center justify-between gap-4 px-5 py-3.5"
                    >
                      <div className="min-w-0">
                        <p className="line-clamp-2 font-semibold break-words text-ink">
                          {log.exerciseName}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                          <span>{formatTrainedOn(log.trainedOn)}</span>
                          <LogShiftBadge shift={log.shift} />
                        </p>
                      </div>
                      <span className="shrink-0">
                        <ScoreBadge score={log.score} showMax />
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="border-t border-line px-5 py-0.5">
                  <Link
                    to="/app/historial"
                    className={`inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-brand-800 underline underline-offset-2 hover:text-brand-900 ${focusRingClass}`}
                  >
                    Ver todo el historial
                  </Link>
                </div>
              </>
            )}
          </section>
        </div>

        <section
          aria-labelledby="quick-actions"
          className="h-fit rounded-2xl border border-line bg-surface p-5 shadow-sm"
        >
          <h2 id="quick-actions" className="text-lg font-semibold text-ink">
            Accesos rápidos
          </h2>
          <div className="mt-4 grid gap-3 max-lg:grid-cols-2 max-sm:grid-cols-1">
            <Link to={trainTo} className={quickActionClass}>
              <Icon name="activity" />
              <span className="flex-1">Entrenar</span>
            </Link>
            <Link to="/app/historial" className={quickActionClass}>
              <Icon name="clock" />
              <span className="flex-1">Historial</span>
            </Link>
            <Link to="/app/estadisticas" className={quickActionClass}>
              <Icon name="chart" />
              <span className="flex-1">Estadísticas</span>
            </Link>
            <Link to="/app/mascotas/nueva" className={quickActionClass}>
              <Icon name="plus" />
              <span className="flex-1">Añadir una mascota</span>
            </Link>
          </div>
        </section>
      </div>
    </>
  );
};

// Carga la actividad de UNA mascota. Se monta con `key` de la mascota: al cambiarla se vuelve a pedir todo
// con su estado de «cargando».
const PetOverview = ({
  pet,
  pets,
  reloadPets,
}: {
  pet: Pet;
  pets: PetsState;
  reloadPets: () => void;
}) => {
  const { from, to } = useMemo(() => statsRangeFor(DEFAULT_STATS_PERIOD), []);
  const stats = useRemote(() => getPetStats(pet.id, { from, to }), `stats|${pet.id}|${from}|${to}`);
  const logs = useRemote(
    () => listTrainingLogs({ petId: pet.id, limit: RECENT_LOGS }),
    `logs|${pet.id}`,
  );
  return (
    <Overview
      pet={pet}
      pets={pets}
      reloadPets={reloadPets}
      noPetCaption=""
      stats={stats.state}
      logs={logs.state}
      reloadStats={stats.reload}
      reloadLogs={logs.reload}
    />
  );
};

export const DashboardPage = () => {
  const { pets, activePet: pet, reload } = useActivePet();

  const noPetCaption =
    pets.status === 'loading'
      ? 'Cargando tus mascotas…'
      : pets.status === 'ready'
        ? 'Añade una mascota para ver su actividad.'
        : 'No hemos podido cargar tus mascotas.';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Resumen de entrenamiento"
        description={pet ? `Actividad y progreso de ${pet.name} en los ${PERIOD_TEXT}.` : undefined}
      />

      {pet ? (
        <PetOverview key={pet.id} pet={pet} pets={pets} reloadPets={reload} />
      ) : (
        <Overview
          pet={null}
          pets={pets}
          reloadPets={reload}
          noPetCaption={noPetCaption}
          stats={null}
          logs={null}
          reloadStats={() => {}}
          reloadLogs={() => {}}
        />
      )}
    </div>
  );
};
