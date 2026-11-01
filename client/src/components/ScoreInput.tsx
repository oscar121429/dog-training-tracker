import {
  TRAINING_SCORES,
  TRAINING_SCORE_DESCRIPTIONS,
  type TrainingScore,
} from '@dog-training/shared';

// Selector de puntuación de 0 a 4: un grupo de botones de opción con la descripción de cada valor.
// Es solo de presentación: no guarda nada ni llama a la API; quien lo usa decide qué hacer al elegir.
//  - `value` null significa «sin puntuar» y deja todas las opciones sin marcar: la ausencia de
//    puntuación no es un 0 (un 0 marca la opción «0»).
//  - Los botones de opción nativos dan el teclado (flechas, Tab) y el lector de pantalla anuncia el
//    grupo por su leyenda y el error asociado.

interface ScoreInputProps {
  // Nombre del grupo de opciones; el mensaje de error toma `${name}-error` como id.
  name: string;
  legend: string;
  value: number | null;
  onChange: (score: TrainingScore) => void;
  error?: string | undefined;
  disabled?: boolean;
}

export const ScoreInput = ({ name, legend, value, onChange, error, disabled }: ScoreInputProps) => (
  <fieldset
    aria-describedby={error ? `${name}-error` : undefined}
    disabled={disabled}
    className="space-y-2"
  >
    <legend className="text-sm font-medium text-slate-700">{legend}</legend>
    {TRAINING_SCORES.map((score) => (
      <label
        key={score}
        className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 px-3 py-2 has-[:checked]:border-slate-900 has-[:checked]:bg-slate-50"
      >
        <input
          type="radio"
          name={name}
          value={score}
          checked={value === score}
          disabled={disabled}
          onChange={() => onChange(score)}
          className="mt-1"
        />
        <span>
          <span className="font-semibold">{score}</span> — {TRAINING_SCORE_DESCRIPTIONS[score]}
        </span>
      </label>
    ))}
    {error && (
      <p id={`${name}-error`} className="text-sm text-red-700">
        {error}
      </p>
    )}
  </fieldset>
);
