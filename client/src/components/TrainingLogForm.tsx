import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  TRAINING_LOG_NOTES_MAX_LENGTH,
  TRAINING_SCORES,
  TRAINING_SCORE_DESCRIPTIONS,
  trainingDateIssue,
  trainingDateRange,
  trainingLogEditSchema,
  trainingLogInputSchema,
  type Exercise,
  type Pet,
  type TrainingLog,
  type TrainingLogInput,
} from '@dog-training/shared';
import { useRemote } from '../auth/useRemote';
import { DIFFICULTY_LABELS } from '../lib/exerciseFormat';
import { listExercises } from '../services/exercises';
import { listPets } from '../services/pets';
import type { FieldErrors } from '../services/api';
import {
  Alert,
  SelectField,
  TextAreaField,
  TextField,
  buttonClass,
  secondaryButtonClass,
} from './ui';

export type TrainingLogFormResult =
  { ok: true } | { ok: false; fieldErrors?: FieldErrors; message?: string };

type LogField = 'petId' | 'exerciseId' | 'levelId' | 'trainedOn' | 'score' | 'notes';

interface TrainingLogFormProps {
  // Sesión que se edita (si no, es un alta).
  initial?: TrainingLog;
  // Mascota o ejercicio preseleccionados (al abrir el formulario desde su ficha).
  preselect?: { petId?: string | undefined; exerciseId?: string | undefined };
  submitLabel: string;
  cancelTo: string;
  onSubmit: (input: TrainingLogInput) => Promise<TrainingLogFormResult>;
}

// Carga las mascotas y el catálogo de ejercicios accesibles y, cuando están, muestra el formulario.
export const TrainingLogForm = (props: TrainingLogFormProps) => {
  const pets = useRemote(listPets, 'pets');
  const exercises = useRemote(listExercises, 'exercises');

  if (pets.state.status === 'loading' || exercises.state.status === 'loading') {
    return (
      <p className="py-10 text-center text-slate-600" role="status">
        Cargando mascotas y ejercicios…
      </p>
    );
  }
  if (pets.state.status !== 'ready' || exercises.state.status !== 'ready') {
    return (
      <div className="space-y-4">
        <Alert tone="error">
          No hemos podido cargar las mascotas y los ejercicios. Inténtalo de nuevo.
        </Alert>
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => {
            pets.reload();
            exercises.reload();
          }}
        >
          Reintentar
        </button>
      </div>
    );
  }
  if (pets.state.data.length === 0) {
    return (
      <div className="space-y-4">
        <Alert tone="info">Para registrar una sesión primero tienes que añadir una mascota.</Alert>
        <Link to="/app/mascotas/nueva" className={buttonClass}>
          Añadir mascota
        </Link>
      </div>
    );
  }
  return <LoadedForm {...props} pets={pets.state.data} exercises={exercises.state.data} />;
};

const LoadedForm = ({
  initial,
  preselect,
  submitLabel,
  cancelTo,
  onSubmit,
  pets,
  exercises,
}: TrainingLogFormProps & { pets: Pet[]; exercises: Exercise[] }) => {
  const knownPet = (id: string | undefined): string =>
    id !== undefined && pets.some((pet) => pet.id === id) ? id : '';
  const knownExercise = (id: string | undefined): string =>
    id !== undefined && exercises.some((exercise) => exercise.id === id) ? id : '';

  const [petId, setPetId] = useState(initial?.petId ?? knownPet(preselect?.petId));
  const [exerciseId, setExerciseId] = useState(
    initial?.exerciseId ?? knownExercise(preselect?.exerciseId),
  );
  const [levelId, setLevelId] = useState(() => {
    if (initial) return initial.levelId;
    // Con un ejercicio preseleccionado que solo tiene un nivel, se elige ese nivel.
    const levels = exercises.find(
      (exercise) => exercise.id === knownExercise(preselect?.exerciseId),
    )?.levels;
    return levels?.length === 1 ? (levels[0]?.id ?? '') : '';
  });
  const [trainedOn, setTrainedOn] = useState(initial?.trainedOn ?? trainingDateRange().max);
  // Sin valor por defecto: la ausencia de puntuación no es un 0.
  const [score, setScore] = useState<number | null>(initial?.score ?? null);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selectedExercise = exercises.find((exercise) => exercise.id === exerciseId);
  const range = trainingDateRange();
  const isOldSession = initial !== undefined && initial.trainedOn < range.min;

  // Al cambiar de ejercicio el nivel anterior deja de ser coherente: se limpia (o se elige el único).
  const changeExercise = (id: string) => {
    setExerciseId(id);
    const levels = exercises.find((exercise) => exercise.id === id)?.levels ?? [];
    setLevelId(levels.length === 1 ? (levels[0]?.id ?? '') : '');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const found: FieldErrors = {};
    if (exerciseId === '') found.exerciseId = 'Selecciona un ejercicio';
    if (score === null) found.score = 'Selecciona una puntuación';

    // Misma validación que el servidor (esquema compartido). El servidor la repite siempre.
    const input = { petId, levelId, trainedOn, score: score ?? Number.NaN, notes };
    // Al editar, el intervalo de fechas solo se exige si la fecha cambia (así se puede corregir una
    // sesión de más de 30 días sin falsear su fecha); el servidor aplica la misma regla.
    const dateChanged = initial === undefined || trainedOn !== initial.trainedOn;
    const parsed = (
      initial === undefined ? trainingLogInputSchema : trainingLogEditSchema
    ).safeParse(input);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? '');
        if (found[field] === undefined) found[field] = issue.message;
      }
    } else if (initial !== undefined && dateChanged) {
      const dateIssue = trainingDateIssue(trainedOn);
      if (dateIssue !== null) found.trainedOn = dateIssue;
    }
    if (Object.keys(found).length > 0) {
      setErrors(found);
      return;
    }
    setErrors({});

    setSubmitting(true);
    const result = await onSubmit(input as TrainingLogInput);
    setSubmitting(false);
    if (!result.ok) {
      setErrors(result.fieldErrors ?? {});
      const hasFieldErrors = Object.keys(result.fieldErrors ?? {}).length > 0;
      setFormError(
        result.message ??
          (hasFieldErrors ? 'Revisa los campos marcados.' : 'No hemos podido guardar los cambios.'),
      );
    }
  };

  const error = (field: LogField) => errors[field];
  const customExercises = exercises.filter((exercise) => exercise.scope === 'custom');
  const globalExercises = exercises.filter((exercise) => exercise.scope === 'global');

  return (
    <form className="space-y-5" noValidate onSubmit={(event) => void submit(event)}>
      <SelectField
        id="log-pet"
        label="Mascota *"
        value={petId}
        error={error('petId')}
        onChange={(event) => setPetId(event.target.value)}
      >
        <option value="">Selecciona una mascota</option>
        {pets.map((pet) => (
          <option key={pet.id} value={pet.id}>
            {pet.name}
          </option>
        ))}
      </SelectField>

      <div className="grid gap-5 sm:grid-cols-2">
        <SelectField
          id="log-exercise"
          label="Ejercicio *"
          value={exerciseId}
          error={error('exerciseId')}
          onChange={(event) => changeExercise(event.target.value)}
        >
          <option value="">Selecciona un ejercicio</option>
          <optgroup label="Predefinidos">
            {globalExercises.map((exercise) => (
              <option key={exercise.id} value={exercise.id}>
                {exercise.name}
              </option>
            ))}
          </optgroup>
          {customExercises.length > 0 && (
            <optgroup label="Mis ejercicios">
              {customExercises.map((exercise) => (
                <option key={exercise.id} value={exercise.id}>
                  {exercise.name}
                </option>
              ))}
            </optgroup>
          )}
        </SelectField>

        <SelectField
          id="log-level"
          label="Nivel *"
          value={levelId}
          disabled={selectedExercise === undefined}
          hint={selectedExercise === undefined ? 'Elige primero un ejercicio.' : undefined}
          error={error('levelId')}
          onChange={(event) => setLevelId(event.target.value)}
        >
          <option value="">Selecciona un nivel</option>
          {selectedExercise?.levels.map((level) => (
            <option key={level.id} value={level.id}>
              {DIFFICULTY_LABELS[level.difficulty]}
            </option>
          ))}
        </SelectField>
      </div>

      <TextField
        id="log-date"
        label="Fecha *"
        type="date"
        min={isOldSession ? (initial?.trainedOn ?? range.min) : range.min}
        max={range.max}
        value={trainedOn}
        hint={
          isOldSession
            ? 'Esta sesión tiene más de 30 días: puedes editar la puntuación y las observaciones sin cambiar la fecha. Si la cambias, debe estar entre hoy y los últimos 30 días.'
            : 'Puedes registrar sesiones de hoy y de los últimos 30 días.'
        }
        error={error('trainedOn')}
        onChange={(event) => setTrainedOn(event.target.value)}
      />

      <fieldset
        aria-describedby={error('score') ? 'log-score-error' : undefined}
        className="space-y-2"
      >
        <legend className="text-sm font-medium text-slate-700">Puntuación *</legend>
        {TRAINING_SCORES.map((value) => (
          <label
            key={value}
            className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 px-3 py-2 has-[:checked]:border-slate-900 has-[:checked]:bg-slate-50"
          >
            <input
              type="radio"
              name="log-score"
              value={value}
              checked={score === value}
              onChange={() => setScore(value)}
              className="mt-1"
            />
            <span>
              <span className="font-semibold">{value}</span> — {TRAINING_SCORE_DESCRIPTIONS[value]}
            </span>
          </label>
        ))}
        {error('score') && (
          <p id="log-score-error" className="text-sm text-red-700">
            {error('score')}
          </p>
        )}
      </fieldset>

      <TextAreaField
        id="log-notes"
        label="Observaciones"
        rows={4}
        value={notes}
        hint={`Opcional. ${Array.from(notes).length}/${TRAINING_LOG_NOTES_MAX_LENGTH} caracteres`}
        error={error('notes')}
        onChange={(event) => setNotes(event.target.value)}
      />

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
