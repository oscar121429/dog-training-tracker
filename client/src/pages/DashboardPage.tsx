import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useRemote } from '../auth/useRemote';
import { Icon, type IconName } from '../components/icons';
import { PendingBadge } from '../components/ui';
import { listPets } from '../services/pets';

// Inicio de la zona privada. Solo se monta dentro de RequireAuth + AppShell, así que la sesión ya está
// confirmada. Las mascotas son datos reales; las sesiones de entrenamiento y el progreso (Fases 3-5 del
// roadmap) todavía no existen y se muestran como estados vacíos, sin cifras inventadas.

const SummaryCard = ({
  icon,
  label,
  value,
  caption,
}: {
  icon: IconName;
  label: string;
  // Sin valor: guion y "Sin datos".
  value?: string;
  caption: string;
}) => (
  <section
    aria-labelledby={`summary-${icon}`}
    className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
  >
    <div className="flex items-center gap-3">
      <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
        <Icon name={icon} />
      </span>
      <h2 id={`summary-${icon}`} className="text-sm font-medium text-slate-600">
        {label}
      </h2>
    </div>
    {value === undefined ? (
      <p className="mt-4 text-3xl font-bold text-slate-300" aria-label="Sin datos">
        —
      </p>
    ) : (
      <p className="mt-4 text-3xl font-bold text-slate-900">{value}</p>
    )}
    <p className="mt-1 text-sm text-slate-600">{caption}</p>
  </section>
);

const EmptyState = ({
  icon,
  title,
  children,
}: {
  icon: IconName;
  title: string;
  children: ReactNode;
}) => (
  <div className="flex flex-col items-center px-4 py-10 text-center">
    <span className="grid size-14 place-items-center rounded-full bg-slate-100 text-slate-500">
      <Icon name={icon} className="size-7" />
    </span>
    <p className="mt-4 font-semibold">{title}</p>
    <p className="mt-1 max-w-sm text-sm text-slate-600">{children}</p>
  </div>
);

// Acción de una etapa futura: se ve pero no se puede pulsar.
const PendingAction = ({ icon, label }: { icon: IconName; label: string }) => (
  <button
    type="button"
    disabled
    title="Disponible en la próxima etapa"
    className="flex w-full items-center gap-3 rounded-xl border border-dashed border-slate-300 px-4 py-3 text-left text-sm font-medium text-slate-500 disabled:cursor-not-allowed"
  >
    <Icon name={icon} />
    <span className="flex-1">{label}</span>
    <PendingBadge />
  </button>
);

export const DashboardPage = () => {
  const { state } = useRemote(listPets, 'list');

  const petsCard = (() => {
    if (state.status === 'ready') {
      const count = state.data.length;
      return {
        value: String(count),
        caption:
          count === 0
            ? 'Todavía no hay mascotas registradas.'
            : count === 1
              ? '1 mascota registrada.'
              : `${count} mascotas registradas.`,
      };
    }
    return {
      value: undefined,
      caption:
        state.status === 'loading'
          ? 'Cargando tus mascotas…'
          : 'No hemos podido cargar tus mascotas.',
    };
  })();

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Resumen de entrenamiento</h1>

      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryCard icon="paw" label="Mascotas" {...petsCard} />
        <SummaryCard
          icon="activity"
          label="Sesiones de entrenamiento"
          caption="Aún no hay sesiones registradas."
        />
        <SummaryCard icon="trend" label="Progreso" caption="Sin datos de progreso todavía." />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <section
          aria-labelledby="recent-activity"
          className="rounded-2xl border border-slate-200 bg-white shadow-sm lg:col-span-2"
        >
          <h2 id="recent-activity" className="border-b border-slate-100 px-5 py-4 font-semibold">
            Actividad reciente
          </h2>
          <EmptyState icon="activity" title="Todavía no hay actividad">
            Cuando registres entrenamientos, aquí verás los últimos ejercicios y sus puntuaciones.
          </EmptyState>
        </section>

        <section
          aria-labelledby="quick-actions"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <h2 id="quick-actions" className="font-semibold">
            Accesos rápidos
          </h2>
          <div className="mt-4 space-y-3">
            <Link
              to="/app/mascotas/nueva"
              className="flex w-full items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-left text-sm font-medium text-emerald-900 transition hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              <Icon name="plus" />
              <span className="flex-1">Añadir una mascota</span>
            </Link>
            <PendingAction icon="dumbbell" label="Registrar una sesión" />
          </div>
        </section>
      </div>
    </div>
  );
};
