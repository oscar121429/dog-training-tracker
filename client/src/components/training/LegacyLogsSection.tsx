import type { LegacyTrainingLog } from '@dog-training/shared';
import { useId } from 'react';
import { formatLevel, formatScore, scoreDescription } from '../../lib/trainingFormat';

// Registros del día sin turno (anteriores a los turnos o creados con «Registrar sesión»), en un apartado
// aparte y de solo lectura. No se asignan nunca a un turno. Sin registros no pinta nada.

export const LegacyLogsSection = ({ logs }: { logs: readonly LegacyTrainingLog[] }) => {
  const id = useId();
  if (logs.length === 0) return null;

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-3">
      <div>
        <h2 id={`${id}-title`} className="text-lg font-semibold text-slate-900">
          Registros sin turno
        </h2>
        <p className="text-sm text-slate-600">
          Sesiones de este día que no pertenecen a ningún turno. Son de solo lectura.
        </p>
      </div>
      <ul className="space-y-3">
        {logs.map((log) => (
          <li
            key={log.id}
            className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm sm:p-6"
          >
            <p className="text-base font-semibold text-slate-900">{log.exerciseName}</p>
            <p className="mt-1 text-slate-700">
              {formatLevel(log)} · {formatScore(log.score)} — {scoreDescription(log.score)}
            </p>
            {log.notes !== null && log.notes !== '' && (
              <p className="mt-1 whitespace-pre-line text-slate-900">{log.notes}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};
