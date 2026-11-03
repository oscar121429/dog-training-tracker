import { useEffect, useId, useRef, useState } from 'react';
import { MAX_PLAN_EXERCISES, type Exercise } from '@dog-training/shared';
import {
  categoryOptions,
  difficultyOptions,
  filterExercises,
  type ExerciseFilters,
} from '../../lib/exerciseFormat';
import { CategoryBadge, DifficultyBadge, ScopeBadge } from '../ExerciseBadges';
import { Icon } from '../icons';
import { Alert, SelectField, TextField, buttonClass, secondaryButtonClass } from '../ui';

// Ejercicios del catálogo que todavía no están en el plan común, con búsqueda y filtros, y un botón
// «Añadir» en cada uno. Solo comunica qué ejercicio se quiere añadir: el padre actualiza el borrador (se
// añadirá al final; ver lib/planEdit.ts). No guarda nada ni llama a la API.
//  - Los filtros son los del catálogo (filterExercises): nombre sin distinguir tildes ni mayúsculas,
//    categoría y nivel.
//  - Con el límite alcanzado el catálogo y la búsqueda siguen visibles y los botones se desactivan.
//  - Foco: al añadir un ejercicio desaparece de la lista; el foco pasa al «Añadir» del que ocupa su sitio
//    (o del anterior) y, si no queda ninguno, a la propia sección.

interface ExercisePickerProps {
  // Catálogo completo accesible para la persona.
  exercises: readonly Exercise[];
  // Ids de los ejercicios que ya están en el plan.
  plannedIds: readonly string[];
  onAdd: (exerciseId: string) => void;
  // Bloquea todos los botones (p. ej. mientras se guarda el plan).
  disabled?: boolean;
  // El plan ya tiene el máximo de ejercicios.
  maxReached?: boolean;
}

const NO_FILTERS: ExerciseFilters = { search: '', category: '', difficulty: '' };

const EmptyState = ({ title, children }: { title: string; children?: string }) => (
  <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center">
    <p className="font-semibold">{title}</p>
    {children !== undefined && <p className="mt-1 text-sm text-slate-600">{children}</p>}
  </div>
);

export const ExercisePicker = ({
  exercises,
  plannedIds,
  onAdd,
  disabled = false,
  maxReached = false,
}: ExercisePickerProps) => {
  const id = useId();
  const [filters, setFilters] = useState<ExerciseFilters>(NO_FILTERS);
  const section = useRef<HTMLElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  // Añadido pendiente de reflejarse en la lista: decide dónde queda el foco tras el siguiente render.
  const pending = useRef<{ id: string; index: number } | null>(null);
  const [lastAdded, setLastAdded] = useState<{ id: string; name: string } | null>(null);

  const planned = new Set(plannedIds);
  const available = exercises.filter((exercise) => !planned.has(exercise.id));
  const visible = filterExercises(available, filters);
  const hasFilters = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);

  useEffect(() => {
    const request = pending.current;
    pending.current = null;
    if (request === null) return;
    // Si el padre no lo añadió, no hay nada que recolocar.
    if (visible.some((exercise) => exercise.id === request.id)) return;
    const next = visible[request.index] ?? visible[request.index - 1];
    const button = next === undefined ? undefined : buttons.current.get(next.id);
    if (button !== undefined && !button.disabled) button.focus();
    else section.current?.focus();
  });

  const add = (exercise: Exercise, index: number) => {
    pending.current = { id: exercise.id, index };
    setLastAdded({ id: exercise.id, name: exercise.name });
    onAdd(exercise.id);
  };

  const announcement =
    lastAdded !== null && planned.has(lastAdded.id) ? `${lastAdded.name} añadido al plan` : '';

  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label="Ejercicios disponibles"
      className="space-y-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
    >
      {maxReached && (
        <Alert tone="info">
          Has alcanzado el límite de {MAX_PLAN_EXERCISES} ejercicios en el plan. Quita alguno para
          poder añadir otro.
        </Alert>
      )}

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {exercises.length === 0 ? (
        <EmptyState title="No hay ejercicios en el catálogo">
          Crea un ejercicio para poder añadirlo al plan.
        </EmptyState>
      ) : available.length === 0 ? (
        <EmptyState title="Todos los ejercicios del catálogo ya están en el plan" />
      ) : (
        <>
          <form
            role="search"
            aria-label="Buscar ejercicios para añadir"
            className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3"
            onSubmit={(event) => event.preventDefault()}
          >
            <TextField
              id={`${id}-search`}
              label="Buscar por nombre"
              type="search"
              autoComplete="off"
              value={filters.search}
              onChange={(event) => setFilters({ ...filters, search: event.target.value })}
            />
            <SelectField
              id={`${id}-category`}
              label="Categoría"
              value={filters.category}
              onChange={(event) =>
                setFilters({
                  ...filters,
                  category: event.target.value as ExerciseFilters['category'],
                })
              }
            >
              <option value="">Todas</option>
              {categoryOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </SelectField>
            <SelectField
              id={`${id}-difficulty`}
              label="Dificultad"
              value={filters.difficulty}
              onChange={(event) =>
                setFilters({
                  ...filters,
                  difficulty: event.target.value as ExerciseFilters['difficulty'],
                })
              }
            >
              <option value="">Todas</option>
              {difficultyOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </SelectField>
          </form>

          <p className="text-sm text-slate-600" role="status">
            {visible.length === 1
              ? '1 ejercicio disponible'
              : `${visible.length} ejercicios disponibles`}
            {hasFilters ? ' con los filtros aplicados' : ''}
          </p>

          {visible.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center">
              <p className="font-semibold">Ningún ejercicio coincide con tu búsqueda</p>
              <p className="mt-1 text-sm text-slate-600">
                Prueba con otro nombre o quita algún filtro.
              </p>
              <button
                type="button"
                onClick={() => setFilters(NO_FILTERS)}
                className={`${secondaryButtonClass} mt-4`}
              >
                Quitar filtros
              </button>
            </div>
          ) : (
            <ul aria-label="Ejercicios que se pueden añadir" className="space-y-3">
              {visible.map((exercise, index) => (
                <li
                  key={exercise.id}
                  className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <p className="font-semibold break-words">{exercise.name}</p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ScopeBadge scope={exercise.scope} />
                      <CategoryBadge category={exercise.category} />
                      {exercise.levels.map((level) => (
                        <DifficultyBadge key={level.id} difficulty={level.difficulty} />
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    ref={(element) => {
                      if (element === null) buttons.current.delete(exercise.id);
                      else buttons.current.set(exercise.id, element);
                    }}
                    aria-label={`Añadir ${exercise.name}`}
                    disabled={disabled || maxReached}
                    onClick={() => add(exercise, index)}
                    className={`${buttonClass} gap-1.5 px-3 py-2 text-sm`}
                  >
                    <Icon name="plus" className="size-4" />
                    Añadir
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
};
