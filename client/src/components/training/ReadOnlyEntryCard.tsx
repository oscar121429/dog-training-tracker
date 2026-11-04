import type { TrainingDayEntry } from '@dog-training/shared';
import { useId } from 'react';
import { formatLevel, formatScore, scoreDescription } from '../../lib/trainingFormat';
import { secondaryButtonClass } from '../ui';

// Tarjeta de solo lectura de un ejercicio retirado del plan que conserva un registro del día. Es solo
// de presentación: muestra el nivel, la puntuación y las observaciones guardados, y no ofrece editar,
// guardar ni eliminar. «Fuera del plan actual» se indica con texto (no solo con color). El enlace al
// Historial es opcional y lo decide quien la usa: aquí solo hay un botón que avisa con `onViewHistory`,
// sin conocer rutas ni navegación. Sin registro no hay nada que mostrar y no se pinta.

export interface ReadOnlyEntryCardProps {
  entry: TrainingDayEntry;
  onViewHistory?: (() => void) | undefined;
}

export const ReadOnlyEntryCard = ({ entry, onViewHistory }: ReadOnlyEntryCardProps) => {
  const id = useId();
  const { exercise, log } = entry;
  if (log === null) return null;

  return (
    <article
      aria-labelledby={`${id}-title`}
      className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-6"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${id}-title`} className="text-lg font-semibold text-slate-900">
          {exercise.name}
        </h3>
        <p className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-300 ring-inset">
          Fuera del plan actual
        </p>
      </header>

      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="font-medium text-slate-600">Nivel</dt>
          <dd className="text-slate-900">{formatLevel(log)}</dd>
        </div>
        <div>
          <dt className="font-medium text-slate-600">Puntuación</dt>
          <dd className="text-slate-900">
            {formatScore(log.score)} — {scoreDescription(log.score)}
          </dd>
        </div>
        {log.notes !== null && log.notes !== '' && (
          <div className="sm:col-span-2">
            <dt className="font-medium text-slate-600">Observaciones</dt>
            <dd className="whitespace-pre-line text-slate-900">{log.notes}</dd>
          </div>
        )}
      </dl>

      {onViewHistory && (
        <button
          type="button"
          className={secondaryButtonClass}
          aria-label={`Ver ${exercise.name} en el Historial`}
          onClick={onViewHistory}
        >
          Ver en Historial
        </button>
      )}
    </article>
  );
};
