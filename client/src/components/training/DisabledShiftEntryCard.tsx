import type { TrainingDayEntry } from '@dog-training/shared';
import { useId } from 'react';
import { formatLevel, formatScore, scoreDescription } from '../../lib/trainingFormat';

// Tarjeta de solo lectura de un ejercicio DEL PLAN en un turno desactivado. Es el equivalente de
// ExerciseScoreCard sin controles: muestra lo que haya guardado (nivel, puntuación y observaciones) o
// «Sin puntuar», y no ofrece guardar, descartar ni quitar nada. Se distingue de ReadOnlyEntryCard, que es
// para ejercicios retirados del plan y siempre tiene un registro.

export const DisabledShiftEntryCard = ({ entry }: { entry: TrainingDayEntry }) => {
  const id = useId();
  const { exercise, log } = entry;

  return (
    <article
      aria-labelledby={`${id}-title`}
      className="space-y-3 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-4 sm:p-6"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${id}-title`} className="text-lg font-semibold text-slate-900">
          {exercise.name}
        </h3>
        <p className="text-sm font-medium text-slate-600">
          {log === null ? 'Sin puntuar' : 'Puntuación guardada'}
        </p>
      </header>

      {log !== null && (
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
      )}
    </article>
  );
};
