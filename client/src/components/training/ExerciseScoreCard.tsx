import { TRAINING_LOG_NOTES_MAX_LENGTH, type TrainingDayEntry } from '@dog-training/shared';
import { useId, useRef, useState } from 'react';
import { draftIssues, type ExerciseDraft } from '../../lib/trainingDayEdit';
import { DIFFICULTY_LABELS } from '../../lib/exerciseFormat';
import { ScoreInput } from '../ScoreInput';
import { Alert, SelectField, TextAreaField, buttonClass, secondaryButtonClass } from '../ui';

// Tarjeta editable de un ejercicio del plan en un turno activo. Es solo de presentación: no llama a la
// API ni calcula borradores (eso es de lib/trainingDayEdit.ts y de la pantalla que la usa). Recibe los
// valores de los controles ya resueltos (`draft`) y avisa de cada acción con callbacks; quien la usa
// guarda, descarta o elimina y devuelve el resultado en `status` y `error`.
//  - Instrucciones y criterio de éxito del nivel elegido, en apartados desplegables nativos
//    (<details>), que ya se manejan con teclado (Intro o Espacio sobre el resumen).
//  - La puntuación nunca se selecciona sola (`draft.score` null = sin puntuar) y el 0 es válida.
//  - «Guardar» solo está activo con cambios y datos válidos, y no mientras se guarda o se elimina.
//  - «Quitar puntuación» pide confirmación en la propia tarjeta y solo existe si hay un registro que se
//    puede eliminar (`canDelete`).
//  - El estado se comunica siempre con texto (sin puntuar, guardada, cambios sin guardar...), no solo
//    con color.

export type ExerciseCardStatus = 'idle' | 'saving' | 'deleting';

export interface ExerciseScoreCardProps {
  entry: TrainingDayEntry;
  // Valores de los controles (borrador, o lo guardado si no hay borrador).
  draft: ExerciseDraft;
  // ¿Difiere el borrador de lo guardado?
  dirty: boolean;
  // ¿Se puede eliminar el registro de esta tarjeta? (turno activo, fecha en intervalo...). Sin registro
  // guardado no hay nada que quitar, aunque sea true.
  canDelete: boolean;
  // Operación en curso: bloquea los controles y evita envíos duplicados.
  status?: ExerciseCardStatus;
  // Mensaje de error del último intento (guardar o quitar), ya redactado por quien la usa.
  error?: string | undefined;
  onChange: (patch: Partial<ExerciseDraft>) => void;
  onSave: () => void;
  onDiscard: () => void;
  // Se llama solo tras confirmar.
  onDelete: () => void;
}

const statusText = (entry: TrainingDayEntry, dirty: boolean): string => {
  if (dirty) return 'Cambios sin guardar';
  return entry.log === null ? 'Sin puntuar' : 'Puntuación guardada';
};

export const ExerciseScoreCard = ({
  entry,
  draft,
  dirty,
  canDelete,
  status = 'idle',
  error,
  onChange,
  onSave,
  onDiscard,
  onDelete,
}: ExerciseScoreCardProps) => {
  const id = useId();
  const [confirming, setConfirming] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  const { exercise } = entry;
  const busy = status !== 'idle';
  const issues = draftIssues(entry, draft);
  const valid = Object.keys(issues).length === 0;
  const level = exercise.levels.find((item) => item.id === draft.levelId);
  const noteLength = Array.from(draft.notes.trim()).length;
  const showRemove = canDelete && entry.log !== null;
  // Los avisos de nivel y puntuación solo aparecen cuando la persona ya ha empezado a editar; el de
  // observaciones, siempre que se pase del máximo.
  const levelError = dirty ? issues.levelId : undefined;
  const scoreError = dirty ? issues.score : undefined;

  const save = () => {
    if (busy || !dirty || !valid) return;
    onSave();
  };

  return (
    <article
      aria-labelledby={`${id}-title`}
      aria-busy={busy || undefined}
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${id}-title`} className="text-lg font-semibold text-slate-900">
          {exercise.name}
        </h3>
        <p className="text-sm font-medium text-slate-600">{statusText(entry, dirty)}</p>
      </header>

      {error && <Alert tone="error">{error}</Alert>}

      <SelectField
        id={`${id}-level`}
        label="Nivel *"
        value={draft.levelId}
        disabled={busy}
        error={levelError}
        onChange={(event) => onChange({ levelId: event.target.value })}
      >
        <option value="">Selecciona un nivel</option>
        {exercise.levels.map((item) => (
          <option key={item.id} value={item.id}>
            {DIFFICULTY_LABELS[item.difficulty]}
          </option>
        ))}
      </SelectField>

      <div className="space-y-2">
        <details className="rounded-lg border border-slate-200 px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900">
            Instrucciones
          </summary>
          <p className="mt-2 text-sm whitespace-pre-line text-slate-700">
            {level ? level.instructions : 'Selecciona un nivel para ver las instrucciones.'}
          </p>
        </details>
        <details className="rounded-lg border border-slate-200 px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900">
            Criterio de éxito
          </summary>
          <p className="mt-2 text-sm whitespace-pre-line text-slate-700">
            {level ? level.successCriteria : 'Selecciona un nivel para ver el criterio de éxito.'}
          </p>
        </details>
      </div>

      <ScoreInput
        name={`${id}-score`}
        legend="Puntuación *"
        value={draft.score}
        error={scoreError}
        disabled={busy}
        onChange={(score) => onChange({ score })}
      />

      <TextAreaField
        id={`${id}-notes`}
        label="Observaciones"
        rows={3}
        value={draft.notes}
        disabled={busy}
        error={issues.notes}
        hint={
          noteLength > 0 ? `${noteLength}/${TRAINING_LOG_NOTES_MAX_LENGTH} caracteres` : undefined
        }
        onChange={(event) => onChange({ notes: event.target.value })}
      />

      {confirming && showRemove && (
        <div
          role="group"
          aria-labelledby={`${id}-confirm`}
          className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900"
        >
          <p id={`${id}-confirm`}>
            ¿Quitar la puntuación de «{exercise.name}»? Se eliminará el registro guardado.
            {dirty && ' Los cambios sin guardar de esta tarjeta también se descartarán.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={secondaryButtonClass}
              autoFocus
              onClick={() => {
                setConfirming(false);
                removeButton.current?.focus();
              }}
            >
              Cancelar
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => {
                if (busy) return;
                setConfirming(false);
                onDelete();
              }}
            >
              Sí, quitar puntuación
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={buttonClass}
          aria-label={`Guardar ${exercise.name}`}
          disabled={busy || !dirty || !valid}
          onClick={save}
        >
          {status === 'saving' ? 'Guardando…' : 'Guardar'}
        </button>
        <button
          type="button"
          className={secondaryButtonClass}
          aria-label={`Descartar cambios de ${exercise.name}`}
          disabled={busy || !dirty}
          onClick={onDiscard}
        >
          Descartar
        </button>
        {showRemove && (
          <button
            ref={removeButton}
            type="button"
            className={secondaryButtonClass}
            aria-label={`Quitar puntuación de ${exercise.name}`}
            aria-expanded={confirming}
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            {status === 'deleting' ? 'Quitando…' : 'Quitar puntuación'}
          </button>
        )}
      </div>
    </article>
  );
};
