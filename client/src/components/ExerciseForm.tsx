import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  EXERCISE_CRITERIA_MAX_LENGTH,
  EXERCISE_DESCRIPTION_MAX_LENGTH,
  EXERCISE_DIFFICULTIES,
  EXERCISE_INSTRUCTIONS_MAX_LENGTH,
  exerciseInputSchema,
  type Exercise,
  type ExerciseDifficulty,
  type ExerciseInput,
} from '@dog-training/shared';
import { categoryOptions, DIFFICULTY_LABELS } from '../lib/exerciseFormat';
import type { FieldErrors } from '../services/api';
import {
  Alert,
  SelectField,
  TextAreaField,
  TextField,
  buttonClass,
  secondaryButtonClass,
} from './ui';

export type ExerciseFormResult =
  { ok: true } | { ok: false; fieldErrors?: FieldErrors; message?: string };

interface LevelState {
  enabled: boolean;
  instructions: string;
  successCriteria: string;
}

const emptyLevels = (): Record<ExerciseDifficulty, LevelState> => ({
  facil: { enabled: true, instructions: '', successCriteria: '' },
  intermedio: { enabled: false, instructions: '', successCriteria: '' },
  avanzado: { enabled: false, instructions: '', successCriteria: '' },
});

const levelsFrom = (exercise: Exercise | undefined): Record<ExerciseDifficulty, LevelState> => {
  const levels = emptyLevels();
  if (!exercise) return levels;
  for (const difficulty of EXERCISE_DIFFICULTIES) {
    const existing = exercise.levels.find((level) => level.difficulty === difficulty);
    levels[difficulty] = existing
      ? { enabled: true, ...pick(existing) }
      : { enabled: false, instructions: '', successCriteria: '' };
  }
  return levels;
};

const pick = (level: Exercise['levels'][number]) => ({
  instructions: level.instructions,
  successCriteria: level.successCriteria,
});

// Los errores de nivel llegan como "levels.<índice>.<campo>" (el índice es la posición entre los
// niveles incluidos, de fácil a avanzado). Se traducen a "<dificultad>.<campo>".
const toFieldKey = (path: string, included: ExerciseDifficulty[]): string => {
  const match = /^levels\.(\d+)\.(instructions|successCriteria)$/.exec(path);
  if (!match) return path;
  const difficulty = included[Number(match[1])];
  return difficulty ? `${difficulty}.${match[2]}` : 'levels';
};

interface ExerciseFormProps {
  initial?: Exercise;
  submitLabel: string;
  cancelTo: string;
  onSubmit: (input: ExerciseInput) => Promise<ExerciseFormResult>;
}

export const ExerciseForm = ({ initial, submitLabel, cancelTo, onSubmit }: ExerciseFormProps) => {
  const [name, setName] = useState(initial?.name ?? '');
  const [category, setCategory] = useState<string>(initial?.category ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [levels, setLevels] = useState(() => levelsFrom(initial));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const updateLevel = (difficulty: ExerciseDifficulty, change: Partial<LevelState>) =>
    setLevels((current) => ({ ...current, [difficulty]: { ...current[difficulty], ...change } }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const included = EXERCISE_DIFFICULTIES.filter((difficulty) => levels[difficulty].enabled);
    const input = {
      name,
      category,
      description,
      levels: included.map((difficulty) => ({
        difficulty,
        instructions: levels[difficulty].instructions,
        successCriteria: levels[difficulty].successCriteria,
      })),
    };
    // Misma validación que el servidor (esquema compartido).
    const parsed = exerciseInputSchema.safeParse(input);
    if (!parsed.success) {
      const found: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = toFieldKey(issue.path.map(String).join('.'), included);
        if (found[key] === undefined) found[key] = issue.message;
      }
      setErrors(found);
      return;
    }
    setErrors({});

    setSubmitting(true);
    const result = await onSubmit(input as ExerciseInput);
    setSubmitting(false);
    if (!result.ok) {
      const mapped: FieldErrors = {};
      for (const [path, message] of Object.entries(result.fieldErrors ?? {})) {
        mapped[toFieldKey(path, included)] = message;
      }
      setErrors(mapped);
      setFormError(
        result.message ??
          (Object.keys(mapped).length > 0
            ? 'Revisa los campos marcados.'
            : 'No hemos podido guardar los cambios.'),
      );
    }
  };

  return (
    <form className="space-y-6" noValidate onSubmit={(event) => void submit(event)}>
      <TextField
        id="exercise-name"
        label="Nombre *"
        required
        autoComplete="off"
        value={name}
        error={errors.name}
        onChange={(event) => setName(event.target.value)}
      />
      <SelectField
        id="exercise-category"
        label="Categoría *"
        required
        value={category}
        error={errors.category}
        onChange={(event) => setCategory(event.target.value)}
      >
        <option value="">Elige una categoría</option>
        {categoryOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        id="exercise-description"
        label="Descripción"
        rows={3}
        value={description}
        hint={`Opcional. ${Array.from(description).length}/${EXERCISE_DESCRIPTION_MAX_LENGTH} caracteres`}
        error={errors.description}
        onChange={(event) => setDescription(event.target.value)}
      />

      <fieldset className="space-y-4">
        <legend className="text-sm font-medium text-slate-700">Niveles de dificultad *</legend>
        <p className="text-sm text-slate-600">
          Incluye al menos un nivel. Cada nivel necesita instrucciones y un criterio de éxito que se
          pueda observar, por ejemplo «lo hace 4 de 5 veces».
        </p>
        {errors.levels !== undefined && <Alert tone="error">{errors.levels}</Alert>}

        {EXERCISE_DIFFICULTIES.map((difficulty) => {
          const label = DIFFICULTY_LABELS[difficulty];
          const level = levels[difficulty];
          return (
            <div
              key={difficulty}
              className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4"
            >
              <label className="flex items-center gap-3 font-medium">
                <input
                  type="checkbox"
                  className="size-4 accent-emerald-700"
                  checked={level.enabled}
                  onChange={(event) => updateLevel(difficulty, { enabled: event.target.checked })}
                />
                Incluir nivel {label.toLowerCase()}
              </label>
              {level.enabled && (
                <>
                  <TextAreaField
                    id={`level-${difficulty}-instructions`}
                    label={`Instrucciones (nivel ${label.toLowerCase()}) *`}
                    rows={4}
                    value={level.instructions}
                    hint={`${Array.from(level.instructions).length}/${EXERCISE_INSTRUCTIONS_MAX_LENGTH} caracteres`}
                    error={errors[`${difficulty}.instructions`]}
                    onChange={(event) =>
                      updateLevel(difficulty, { instructions: event.target.value })
                    }
                  />
                  <TextAreaField
                    id={`level-${difficulty}-criteria`}
                    label={`Objetivo y criterio de éxito (nivel ${label.toLowerCase()}) *`}
                    rows={2}
                    value={level.successCriteria}
                    hint={`${Array.from(level.successCriteria).length}/${EXERCISE_CRITERIA_MAX_LENGTH} caracteres`}
                    error={errors[`${difficulty}.successCriteria`]}
                    onChange={(event) =>
                      updateLevel(difficulty, { successCriteria: event.target.value })
                    }
                  />
                </>
              )}
            </div>
          );
        })}
      </fieldset>

      {formError !== null && <Alert tone="error">{formError}</Alert>}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Link to={cancelTo} className={secondaryButtonClass}>
          Cancelar
        </Link>
        <button type="submit" disabled={submitting} className={buttonClass}>
          {submitting ? 'Guardando…' : submitLabel}
        </button>
      </div>
    </form>
  );
};
