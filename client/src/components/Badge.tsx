import type { ReactNode } from 'react';
import { formatAverage } from '../lib/statsFormat';

// Etiquetas pequeñas. El texto (nunca solo el color) indica siempre el significado.
//
// `Badge`: estados y etiquetas genéricas, con cinco tonos. Mismo trazo que las etiquetas existentes
// (ShiftBadge, ExerciseBadges), que siguen funcionando igual.
// `ScoreBadge`: una puntuación de 0 a 4 con una escala de color de menor a mayor (tokens `score-*` de
// index.css) y, además del número, cuatro indicadores de nivel: sin color también se lee el valor.

const base = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium';

export type BadgeTone = 'neutral' | 'brand' | 'accent' | 'danger' | 'info';

const tones: Record<BadgeTone, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-1 ring-slate-300 ring-inset',
  brand: 'bg-brand-50 text-brand-800 ring-1 ring-brand-500/30 ring-inset',
  accent: 'bg-amber-50 text-amber-900 ring-1 ring-amber-300 ring-inset',
  danger: 'bg-red-50 text-red-900 ring-1 ring-red-200 ring-inset',
  info: 'bg-white text-ink-muted ring-1 ring-line ring-inset',
};

export const Badge = ({
  tone = 'neutral',
  children,
}: {
  tone?: BadgeTone;
  children: ReactNode;
}) => <span className={`${base} ${tones[tone]}`}>{children}</span>;

const MAX_SCORE = 4;

const scoreTones = [
  'bg-score-0 text-score-0-ink',
  'bg-score-1 text-score-1-ink',
  'bg-score-2 text-score-2-ink',
  'bg-score-3 text-score-3-ink',
  'bg-score-4 text-score-4-ink',
] as const;

const scoreBase = `${base} font-semibold ring-1 ring-black/10 ring-inset`;

export interface ScoreBadgeProps {
  // Puntuación de 0 a 4. Cualquier otro valor (no entero, fuera de rango) no se pinta como puntuación:
  // se muestra «—» sin color de escala, nunca un 0 inventado.
  score: number;
  // Muestra «/4» junto al número.
  showMax?: boolean;
}

export const ScoreBadge = ({ score, showMax = false }: ScoreBadgeProps) => {
  if (!Number.isInteger(score) || score < 0 || score > MAX_SCORE) {
    return (
      <span className={`${base} bg-slate-100 text-slate-700 ring-1 ring-slate-300 ring-inset`}>
        <span className="sr-only">Sin puntuación</span>
        <span aria-hidden="true">—</span>
      </span>
    );
  }
  return (
    <span className={`${scoreBase} ${scoreTones[score]}`} data-score={score}>
      <span className="sr-only">Puntuación </span>
      <span>{score}</span>
      {showMax && <span className="font-normal opacity-80">/{MAX_SCORE}</span>}
      <span aria-hidden="true" className="flex gap-0.5" data-testid="score-pips">
        {Array.from({ length: MAX_SCORE }, (_, index) => (
          <span
            key={index}
            className={`size-1.5 rounded-full bg-current ${index < score ? '' : 'opacity-25'}`}
          />
        ))}
      </span>
    </span>
  );
};

// Una MEDIA de puntuaciones (de 0 a 4, con decimales) con la misma escala de color que `ScoreBadge`: el
// color y los indicadores corresponden al nivel entero más cercano, pero el valor que se lee es siempre la
// media exacta (2 decimales máximo), nunca el redondeo. Un valor fuera de 0–4 no se pinta como media.
export const AverageBadge = ({ average, large = false }: { average: number; large?: boolean }) => {
  if (!Number.isFinite(average) || average < 0 || average > MAX_SCORE) {
    return (
      <span className={`${base} bg-slate-100 text-slate-700 ring-1 ring-slate-300 ring-inset`}>
        <span className="sr-only">Sin media</span>
        <span aria-hidden="true">—</span>
      </span>
    );
  }
  const level = Math.round(average);
  return (
    <span
      className={`${scoreBase} ${scoreTones[level]} ${large ? 'px-3 py-1 text-sm' : ''}`}
      data-average={average}
      data-level={level}
    >
      <span className="sr-only">Media </span>
      <span>{formatAverage(average)}</span>
      <span className="font-normal opacity-80">/{MAX_SCORE}</span>
      <span aria-hidden="true" className="flex gap-0.5" data-testid="score-pips">
        {Array.from({ length: MAX_SCORE }, (_, index) => (
          <span
            key={index}
            className={`size-1.5 rounded-full bg-current ${index < level ? '' : 'opacity-25'}`}
          />
        ))}
      </span>
    </span>
  );
};

// Barra de nivel de una media (0–4): ancho proporcional y color de la escala. Es un indicador visual
// (`role="meter"`) con su valor accesible; el número siempre se muestra aparte.
export const ScoreMeter = ({ average, label }: { average: number; label: string }) => {
  const clamped = Math.min(MAX_SCORE, Math.max(0, average));
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={MAX_SCORE}
      aria-valuenow={clamped}
      aria-valuetext={`${formatAverage(clamped)} de ${MAX_SCORE}`}
      className="h-2 overflow-hidden rounded-full bg-slate-100"
    >
      <div
        className="h-full rounded-full bg-brand-700"
        style={{ width: `${(clamped / MAX_SCORE) * 100}%` }}
        data-testid="meter-fill"
      />
    </div>
  );
};
