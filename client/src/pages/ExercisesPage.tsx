import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Exercise } from '@dog-training/shared';
import { useRemote } from '../auth/useRemote';
import { CategoryBadge, DifficultyBadge, ScopeBadge } from '../components/ExerciseBadges';
import { Icon } from '../components/icons';
import { Alert, SelectField, TextField, buttonClass, secondaryButtonClass } from '../components/ui';
import {
  categoryOptions,
  difficultyOptions,
  filterExercises,
  type ExerciseFilters,
} from '../lib/exerciseFormat';
import { listExercises } from '../services/exercises';

const NO_FILTERS: ExerciseFilters = { search: '', category: '', difficulty: '' };

const ExerciseCard = ({ exercise }: { exercise: Exercise }) => (
  <li>
    <Link
      to={`/app/ejercicios/${exercise.id}`}
      className="flex h-full flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-emerald-300 hover:shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
    >
      <span className="flex flex-wrap items-center gap-2">
        <ScopeBadge scope={exercise.scope} />
        <CategoryBadge category={exercise.category} />
      </span>
      <span className="font-semibold">{exercise.name}</span>
      {exercise.description !== null && (
        <span className="line-clamp-2 text-sm text-slate-600">{exercise.description}</span>
      )}
      <span className="mt-auto flex flex-wrap gap-1.5" aria-label="Niveles disponibles">
        {exercise.levels.map((level) => (
          <DifficultyBadge key={level.id} difficulty={level.difficulty} />
        ))}
      </span>
    </Link>
  </li>
);

const Section = ({
  id,
  title,
  exercises,
}: {
  id: string;
  title: string;
  exercises: Exercise[];
}) => (
  <section aria-labelledby={id} className="space-y-3">
    <h2 id={id} className="text-lg font-semibold">
      {title} <span className="text-sm font-normal text-slate-500">({exercises.length})</span>
    </h2>
    <ul className="grid gap-3 sm:grid-cols-2">
      {exercises.map((exercise) => (
        <ExerciseCard key={exercise.id} exercise={exercise} />
      ))}
    </ul>
  </section>
);

export const ExercisesPage = () => {
  const { state, reload } = useRemote(listExercises, 'list');
  const [filters, setFilters] = useState<ExerciseFilters>(NO_FILTERS);

  const all = state.status === 'ready' ? state.data : null;
  const visible = useMemo(
    () => (all === null ? [] : filterExercises(all, filters)),
    [all, filters],
  );
  const global = visible.filter((exercise) => exercise.scope === 'global');
  const custom = visible.filter((exercise) => exercise.scope === 'custom');
  const hasFilters = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  const hasAnyCustom = all?.some((exercise) => exercise.scope === 'custom') ?? false;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Ejercicios</h1>
        <Link to="/app/ejercicios/nuevo" className={`${buttonClass} gap-2`}>
          <Icon name="plus" className="size-4" />
          Crear ejercicio
        </Link>
      </div>

      {state.status === 'loading' && (
        <p className="py-10 text-center text-slate-600" role="status">
          Cargando el catálogo…
        </p>
      )}

      {(state.status === 'error' || state.status === 'not_found') && (
        <div className="space-y-4">
          <Alert tone="error">No hemos podido cargar los ejercicios. Inténtalo de nuevo.</Alert>
          <button type="button" onClick={reload} className={secondaryButtonClass}>
            Reintentar
          </button>
        </div>
      )}

      {all !== null && (
        <>
          <form
            role="search"
            aria-label="Filtrar ejercicios"
            className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3"
            onSubmit={(event) => event.preventDefault()}
          >
            <TextField
              id="exercise-search"
              label="Buscar por nombre"
              type="search"
              autoComplete="off"
              value={filters.search}
              onChange={(event) => setFilters({ ...filters, search: event.target.value })}
            />
            <SelectField
              id="exercise-category"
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
              id="exercise-difficulty"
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
            {visible.length === 1 ? '1 ejercicio' : `${visible.length} ejercicios`}
            {hasFilters ? ' con los filtros aplicados' : ''}
          </p>

          {visible.length === 0 && hasFilters && (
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
          )}

          {global.length > 0 && (
            <Section id="global-exercises" title="Catálogo predefinido" exercises={global} />
          )}

          {custom.length > 0 && (
            <Section id="custom-exercises" title="Mis ejercicios" exercises={custom} />
          )}

          {!hasAnyCustom && !hasFilters && (
            <section
              aria-labelledby="no-custom"
              className="flex flex-col items-center rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center"
            >
              <h2 id="no-custom" className="font-semibold">
                Todavía no has creado ejercicios personalizados
              </h2>
              <p className="mt-1 max-w-sm text-sm text-slate-600">
                Si te falta algún ejercicio, crea el tuyo con sus instrucciones y su criterio de
                éxito.
              </p>
              <Link to="/app/ejercicios/nuevo" className={`${buttonClass} mt-4`}>
                Crear mi primer ejercicio
              </Link>
            </section>
          )}
        </>
      )}
    </div>
  );
};
