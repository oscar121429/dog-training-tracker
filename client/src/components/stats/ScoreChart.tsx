import { addDaysToCalendarDate, type TrainingStatsPoint } from '@dog-training/shared';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { daysBetween, formatAverage, formatShortDate, pluralize } from '../../lib/statsFormat';

// Gráfica de evolución en SVG propio. Eje vertical: puntuación de 0 a 4, con bandas y rejilla por nivel.
// Eje horizontal: las fechas del intervalo, con su escala real de días. SOLO se dibujan los días con
// puntuaciones: un día sin registros es un hueco (no hay punto ni se interpola) y nunca un 0. La línea solo
// une días consecutivos con datos; un punto aislado se ve como punto con un halo. Los datos también están
// en `ScoreTable` (alternativa tabular).
//
// El ancho sale del contenedor (ResizeObserver) y el alto es fijo: así el texto de los ejes tiene siempre
// su tamaño real en píxeles, en el móvil y en el escritorio, en lugar de encogerse con el SVG.

const HEIGHT = 280;
const MARGIN = { top: 16, right: 16, bottom: 36, left: 34 };
const SCORES = [0, 1, 2, 3, 4] as const;
const FALLBACK_WIDTH = 600;
const MIN_WIDTH = 240;

interface Props {
  points: readonly TrainingStatsPoint[];
  from: string;
  to: string;
  // Qué representa la serie (para el título accesible), p. ej. «Luna · Sentado».
  subject: string;
}

// Ancho del contenedor; sin ResizeObserver (pruebas) o antes de medir, un valor razonable.
const useContainerWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const measured = Math.floor(element.getBoundingClientRect().width);
      if (measured > 0) setWidth(Math.max(MIN_WIDTH, measured));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
};

export const ScoreChart = ({ points, from, to, subject }: Props) => {
  const titleId = useId();
  const descId = useId();
  const { ref, width } = useContainerWidth();
  const spanDays = daysBetween(from, to);
  const plotWidth = width - MARGIN.left - MARGIN.right;
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const x = (date: string): number =>
    MARGIN.left +
    (spanDays === 0 ? plotWidth / 2 : (daysBetween(from, date) / spanDays) * plotWidth);
  const y = (score: number): number => MARGIN.top + plotHeight - (score / 4) * plotHeight;
  const withYear = spanDays > 180;

  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  // Tramos de días consecutivos (la línea no cruza los huecos).
  const segments: TrainingStatsPoint[][] = [];
  for (const point of sorted) {
    const current = segments[segments.length - 1];
    const last = current?.[current.length - 1];
    if (current && last && addDaysToCalendarDate(last.date, 1) === point.date) current.push(point);
    else segments.push([point]);
  }

  const tickTotal = Math.max(1, Math.min(7, Math.floor(plotWidth / 80), spanDays + 1));
  const ticks = Array.from({ length: tickTotal }, (_, index) =>
    addDaysToCalendarDate(
      from,
      tickTotal === 1 ? 0 : Math.round((index * spanDays) / (tickTotal - 1)),
    ),
  );
  const anchorOf = (index: number): 'start' | 'middle' | 'end' => {
    if (ticks.length === 1) return 'middle';
    if (index === 0) return 'start';
    return index === ticks.length - 1 ? 'end' : 'middle';
  };
  const radius = spanDays > 90 ? 3.5 : 5;

  return (
    <div ref={ref} className="w-full">
      <svg
        role="img"
        aria-labelledby={`${titleId} ${descId}`}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        width={width}
        height={HEIGHT}
        className="block max-w-full"
      >
        <title id={titleId}>Evolución de la puntuación media diaria de {subject}</title>
        <desc id={descId}>
          {`Gráfica de puntuaciones de 0 a 4 del ${formatShortDate(from, true)} al ${formatShortDate(to, true)}, con ${pluralize(sorted.length, 'día con datos', 'días con datos')}. Los días sin registros quedan en blanco. Los datos están disponibles en la tabla siguiente.`}
        </desc>

        {/* Bandas alternas por nivel (decorativas). */}
        {[0, 2].map((score) => (
          <rect
            key={`band-${score}`}
            x={MARGIN.left}
            y={y(score + 1)}
            width={plotWidth}
            height={y(score) - y(score + 1)}
            className="fill-canvas"
            aria-hidden="true"
          />
        ))}

        {SCORES.map((score) => (
          <g key={score}>
            <line
              x1={MARGIN.left}
              x2={width - MARGIN.right}
              y1={y(score)}
              y2={y(score)}
              className="stroke-line"
              strokeWidth={1}
            />
            <text
              x={MARGIN.left - 8}
              y={y(score)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-ink-muted text-[12px] font-medium"
              aria-hidden="true"
            >
              {score}
            </text>
          </g>
        ))}

        {ticks.map((date, index) => (
          <text
            key={date}
            x={x(date)}
            y={HEIGHT - 12}
            textAnchor={anchorOf(index)}
            className="fill-ink-muted text-[12px]"
            aria-hidden="true"
          >
            {formatShortDate(date, withYear)}
          </text>
        ))}

        {segments.map((segment) =>
          segment.length > 1 ? (
            <polyline
              key={segment[0]?.date}
              data-testid="chart-line"
              points={segment.map((p) => `${x(p.date)},${y(p.averageScore)}`).join(' ')}
              fill="none"
              className="stroke-brand-700"
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ) : null,
        )}

        {sorted.map((point) => (
          <g key={point.date}>
            {/* Halo: los puntos aislados (sin línea) también se identifican de un vistazo. */}
            <circle
              cx={x(point.date)}
              cy={y(point.averageScore)}
              r={radius + 3}
              className="fill-brand-100"
              aria-hidden="true"
            />
            <circle
              data-testid="chart-point"
              cx={x(point.date)}
              cy={y(point.averageScore)}
              r={radius}
              className="fill-brand-700 stroke-white"
              strokeWidth={2}
            >
              <title>
                {`${formatShortDate(point.date, true)}: media ${formatAverage(point.averageScore)} (${pluralize(point.scoreCount, 'puntuación', 'puntuaciones')})`}
              </title>
            </circle>
          </g>
        ))}
      </svg>
    </div>
  );
};

// Alternativa tabular a la gráfica: los mismos datos, un día por fila.
export const ScoreTable = ({
  points,
  subject,
}: {
  points: readonly TrainingStatsPoint[];
  subject: string;
}) => (
  <details className="rounded-xl border border-line bg-canvas px-4 py-3 text-sm">
    <summary className="-my-3 cursor-pointer rounded-sm py-3 font-medium text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
      Ver los datos de la gráfica en una tabla
    </summary>
    <div className="mt-3 max-h-80 overflow-auto rounded-lg bg-surface">
      <table className="w-full text-left">
        <caption className="sr-only">Puntuación media diaria de {subject}</caption>
        <thead className="sticky top-0 bg-surface">
          <tr className="border-b border-line text-ink-muted">
            <th scope="col" className="px-2 py-2 font-medium sm:px-3">
              Fecha
            </th>
            <th scope="col" className="px-2 py-2 font-medium sm:px-3">
              Media<span className="max-sm:sr-only"> (0 a 4)</span>
            </th>
            <th scope="col" className="px-2 py-2 font-medium sm:px-3">
              <span aria-hidden="true" className="sm:hidden">
                Punt.
              </span>
              <span className="max-sm:sr-only">Puntuaciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.date} className="border-b border-line/60 last:border-0">
              <th scope="row" className="px-2 py-2 font-normal whitespace-nowrap sm:px-3">
                {formatShortDate(point.date, true)}
              </th>
              <td className="px-2 py-2 sm:px-3">{formatAverage(point.averageScore)}</td>
              <td className="px-2 py-2 sm:px-3">{point.scoreCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </details>
);
