import type { TrainingStatsWeek } from '@dog-training/shared';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { formatWeekRange, pluralize } from '../../lib/statsFormat';
import { AverageBadge } from '../Badge';

// Resumen semanal (lunes a domingo, Europe/Madrid): solo las semanas con puntuaciones. La media se muestra
// con `AverageBadge` (el valor exacto, con el color de su nivel).
//  - Desde `sm` (≥ 640 px): tabla.
//  - En móvil: una tarjeta por semana, sin tabla que desborde. Se monta UNA sola de las dos (no hay
//    contenido duplicado para los lectores de pantalla).

const WIDE_QUERY = '(min-width: 640px)';

const WeeksTable = ({ weeks }: { weeks: readonly TrainingStatsWeek[] }) => (
  <table className="w-full text-left text-sm">
    <caption className="sr-only">Resumen semanal de actividad y puntuaciones</caption>
    <thead>
      <tr className="border-b border-line text-ink-muted">
        <th scope="col" className="py-2 pr-4 font-medium">
          Semana
        </th>
        <th scope="col" className="py-2 pr-4 font-medium">
          Días con actividad
        </th>
        <th scope="col" className="py-2 pr-4 font-medium">
          Puntuaciones
        </th>
        <th scope="col" className="py-2 font-medium">
          Media (0 a 4)
        </th>
      </tr>
    </thead>
    <tbody>
      {weeks.map((week) => (
        <tr key={week.weekStart} className="border-b border-line/60 last:border-0">
          <th scope="row" className="py-3 pr-4 font-medium whitespace-nowrap text-ink">
            {formatWeekRange(week.weekStart)}
          </th>
          <td className="py-3 pr-4">{week.activeDays}</td>
          <td className="py-3 pr-4">{week.scoreCount}</td>
          <td className="py-3">
            <AverageBadge average={week.averageScore} />
          </td>
        </tr>
      ))}
    </tbody>
  </table>
);

const WeeksCards = ({ weeks }: { weeks: readonly TrainingStatsWeek[] }) => (
  <ul aria-label="Resumen semanal de actividad y puntuaciones" className="space-y-3">
    {weeks.map((week) => (
      <li key={week.weekStart} className="rounded-xl border border-line bg-canvas p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="font-semibold text-ink">{formatWeekRange(week.weekStart)}</p>
          <AverageBadge average={week.averageScore} />
        </div>
        <p className="mt-2 text-sm text-ink-muted">
          {pluralize(week.activeDays, 'día con actividad', 'días con actividad')} ·{' '}
          {pluralize(week.scoreCount, 'puntuación', 'puntuaciones')}
        </p>
      </li>
    ))}
  </ul>
);

export const WeeklySummary = ({ weeks }: { weeks: readonly TrainingStatsWeek[] }) => {
  const wide = useMediaQuery(WIDE_QUERY, true);
  return wide ? <WeeksTable weeks={weeks} /> : <WeeksCards weeks={weeks} />;
};
