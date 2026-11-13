import { useEffect, useRef, useState } from 'react';
import type { Exercise } from '@dog-training/shared';
import { CategoryBadge, DifficultyBadge, ScopeBadge } from '../ExerciseBadges';
import { Icon, type IconName } from '../icons';
import { secondaryButtonClass } from '../ui';

// Lista ordenada de los ejercicios del plan común, con las acciones Subir, Bajar y Quitar de cada uno.
// Solo muestra lo que recibe y comunica qué ejercicio se quiere mover o quitar: el padre actualiza el
// borrador (ver lib/planEdit.ts). No guarda nada ni llama a la API.
//  - Accesibilidad: cada botón nombra su ejercicio («Subir Sentado»); una región role="status" anuncia la
//    nueva posición o la retirada.
//  - Foco: tras mover, el foco sigue en el mismo botón; si ese botón queda desactivado (el ejercicio
//    llega a un extremo) pasa al botón contrario. Tras quitar, pasa al «Quitar» del ejercicio que ocupa
//    su sitio (o del anterior) y, si la lista queda vacía, al aviso de plan vacío.

type Action = 'up' | 'down' | 'remove';

interface PlanListProps {
  // Ejercicios del plan, en el orden en que se muestran.
  exercises: readonly Exercise[];
  onMoveUp: (exerciseId: string) => void;
  onMoveDown: (exerciseId: string) => void;
  onRemove: (exerciseId: string) => void;
  // Bloquea todas las acciones (p. ej. mientras se guarda el plan).
  disabled?: boolean;
}

const actionButtonClass = `${secondaryButtonClass} gap-1.5 px-3 py-2 text-sm`;
const removeButtonClass =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-semibold max-sm:min-h-11 text-red-700 transition hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:cursor-not-allowed disabled:opacity-60';

const countText = (count: number): string =>
  count === 0
    ? 'El plan está vacío'
    : count === 1
      ? 'Queda 1 ejercicio'
      : `Quedan ${count} ejercicios`;

export const PlanList = ({
  exercises,
  onMoveUp,
  onMoveDown,
  onRemove,
  disabled = false,
}: PlanListProps) => {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const emptyNote = useRef<HTMLParagraphElement>(null);
  // Acción pendiente de reflejarse en la lista: decide dónde queda el foco tras el siguiente render.
  const pending = useRef<{ id: string; action: Action; index: number } | null>(null);
  // Última acción, para el anuncio (la posición y el total se calculan al renderizar).
  const [last, setLast] = useState<{ id: string; name: string; action: Action } | null>(null);

  useEffect(() => {
    const request = pending.current;
    pending.current = null;
    if (request === null) return;
    const press = (id: string, action: Action): boolean => {
      const button = buttons.current.get(`${id}:${action}`);
      if (button === undefined || button.disabled) return false;
      button.focus();
      return true;
    };
    if (request.action === 'remove') {
      // Si el padre no lo quitó, no hay nada que recolocar.
      if (exercises.some((exercise) => exercise.id === request.id)) return;
      const next = exercises[request.index] ?? exercises[request.index - 1];
      if (next === undefined) emptyNote.current?.focus();
      else press(next.id, 'remove');
      return;
    }
    const opposite = request.action === 'up' ? 'down' : 'up';
    if (!press(request.id, request.action)) press(request.id, opposite);
  });

  const request = (action: Action, exercise: Exercise, index: number) => {
    pending.current = { id: exercise.id, action, index };
    setLast({ id: exercise.id, name: exercise.name, action });
    if (action === 'up') onMoveUp(exercise.id);
    else if (action === 'down') onMoveDown(exercise.id);
    else onRemove(exercise.id);
  };

  const position = last === null ? -1 : exercises.findIndex((e) => e.id === last.id);
  const announcement = (() => {
    if (last === null) return '';
    if (last.action === 'remove') {
      return position === -1 ? `${last.name} quitado del plan. ${countText(exercises.length)}` : '';
    }
    return position === -1 ? '' : `${last.name}: posición ${position + 1} de ${exercises.length}`;
  })();

  const actionButton = (
    action: Action,
    exercise: Exercise,
    index: number,
    label: string,
    icon: IconName,
    className: string,
    blocked: boolean,
  ) => (
    <button
      type="button"
      ref={(element) => {
        const key = `${exercise.id}:${action}`;
        if (element === null) buttons.current.delete(key);
        else buttons.current.set(key, element);
      }}
      aria-label={`${label} ${exercise.name}`}
      disabled={disabled || blocked}
      onClick={() => request(action, exercise, index)}
      className={className}
    >
      <Icon name={icon} className="size-4" />
      {label}
    </button>
  );

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        Quitar un ejercicio del plan no elimina sus registros históricos
      </p>

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {exercises.length === 0 ? (
        <p
          ref={emptyNote}
          tabIndex={-1}
          className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center font-semibold"
        >
          Todavía no hay ejercicios en el plan
        </p>
      ) : (
        <ol aria-label="Ejercicios del plan" className="space-y-3">
          {exercises.map((exercise, index) => (
            <li
              key={exercise.id}
              className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span
                  aria-label={`Posición ${index + 1}`}
                  className="grid size-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-sm font-semibold text-slate-700"
                >
                  {index + 1}
                </span>
                <div className="min-w-0 space-y-2">
                  <p className="font-semibold break-words">{exercise.name}</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <ScopeBadge scope={exercise.scope} />
                    <CategoryBadge category={exercise.category} />
                    {exercise.levels.map((level) => (
                      <DifficultyBadge key={level.id} difficulty={level.difficulty} />
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {actionButton(
                  'up',
                  exercise,
                  index,
                  'Subir',
                  'arrowUp',
                  actionButtonClass,
                  index === 0,
                )}
                {actionButton(
                  'down',
                  exercise,
                  index,
                  'Bajar',
                  'arrowDown',
                  actionButtonClass,
                  index === exercises.length - 1,
                )}
                {actionButton(
                  'remove',
                  exercise,
                  index,
                  'Quitar',
                  'close',
                  removeButtonClass,
                  false,
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};
