import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  MAX_PLAN_EXERCISES,
  type Exercise,
  type Pet,
  type TrainingPlan,
} from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { useRemote } from '../auth/useRemote';
import { ExercisePicker } from '../components/plan/ExercisePicker';
import { PlanList } from '../components/plan/PlanList';
import { ShiftToggles } from '../components/plan/ShiftToggles';
import { UnsavedChangesDialog } from '../components/UnsavedChangesDialog';
import { Alert, Card, buttonClass, secondaryButtonClass } from '../components/ui';
import {
  addExercise,
  canAddExercise,
  isDirty,
  moveDown,
  moveUp,
  removeExercise,
  setShiftEnabled,
  toDraft,
  toInput,
  type PlanDraft,
} from '../lib/planEdit';
import { useUnsavedChangesGuard } from '../lib/useUnsavedChangesGuard';
import { listExercises } from '../services/exercises';
import { getPet } from '../services/pets';
import { getPlan, replacePlan } from '../services/plan';

// Editor del plan de entrenamiento de una mascota (/app/mascotas/:petId/plan): lista común de hasta 30
// ejercicios para los cuatro turnos y el estado de cada turno. Se edita un borrador local (lib/planEdit.ts)
// y un único «Guardar cambios» lo envía entero (PUT). Quitar ejercicios o desactivar turnos nunca borra
// registros: el plan es solo configuración.

type Feedback =
  { tone: 'success'; text: string } | { tone: 'error'; text: string; reloadable?: boolean };

const SAVE_ERRORS = {
  limit: `El plan admite como máximo ${MAX_PLAN_EXERCISES} ejercicios. Quita alguno e inténtalo de nuevo.`,
  notFound:
    'La mascota o algún ejercicio del plan ya no está disponible. Recarga los datos para ver el estado actual; los cambios sin guardar se perderán.',
  validation: 'Los datos del plan no son válidos. Revisa los cambios e inténtalo de nuevo.',
  session: 'Tu sesión ha caducado. Vuelve a iniciar sesión.',
  generic: 'No hemos podido guardar el plan. Tus cambios se conservan: inténtalo de nuevo.',
} as const;

export const PlanEditorPage = () => {
  const { petId = '' } = useParams();
  const pet = useRemote(() => getPet(petId), petId);
  const plan = useRemote(() => getPlan(petId), petId);
  const catalog = useRemote(listExercises, 'exercises');

  const reloadAll = () => {
    pet.reload();
    plan.reload();
    catalog.reload();
  };

  const states = [pet.state, plan.state, catalog.state];
  const loading = states.some((s) => s.status === 'loading');
  const missing = pet.state.status === 'not_found' || plan.state.status === 'not_found';
  const failed = states.some((s) => s.status === 'error' || s.status === 'not_found');

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link
        to={`/app/mascotas/${encodeURIComponent(petId)}`}
        className="text-sm font-medium text-slate-600 hover:text-slate-900"
      >
        ← Volver a la ficha
      </Link>

      {loading && !missing && (
        <p className="py-10 text-center text-slate-600" role="status">
          Cargando el plan…
        </p>
      )}

      {missing && (
        <Card>
          <h1 className="text-xl font-semibold">Mascota no encontrada</h1>
          <p className="mt-2 text-slate-600">Esta mascota no existe o ya se ha eliminado.</p>
          <Link to="/app/mascotas" className={`${buttonClass} mt-4`}>
            Ver mis mascotas
          </Link>
        </Card>
      )}

      {!missing && !loading && failed && (
        <div className="space-y-4">
          <Alert tone="error">No hemos podido cargar el plan. Inténtalo de nuevo.</Alert>
          <button type="button" onClick={reloadAll} className={secondaryButtonClass}>
            Reintentar
          </button>
        </div>
      )}

      {pet.state.status === 'ready' &&
        plan.state.status === 'ready' &&
        catalog.state.status === 'ready' && (
          <Editor
            pet={pet.state.data}
            initialPlan={plan.state.data}
            catalog={catalog.state.data}
            onReload={reloadAll}
          />
        )}
    </div>
  );
};

interface EditorProps {
  pet: Pet;
  initialPlan: TrainingPlan;
  catalog: Exercise[];
  onReload: () => void;
}

const Editor = ({ pet, initialPlan, catalog, onReload }: EditorProps) => {
  const { state: auth, refresh } = useAuth();
  // Último plan guardado (el del servidor) y borrador en edición.
  const [saved, setSaved] = useState(initialPlan);
  const [draft, setDraft] = useState<PlanDraft>(() => toDraft(initialPlan));
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  // Evita dobles envíos aunque se pulse dos veces antes de que React vuelva a pintar.
  const inFlight = useRef(false);

  const dirty = isDirty(draft, saved);
  const guard = useUnsavedChangesGuard(dirty);

  // Ejercicios del borrador, en orden. Los datos salen del catálogo y del último plan guardado (un
  // ejercicio del plan siempre viene en la respuesta del servidor).
  const byId = new Map<string, Exercise>();
  for (const item of saved.items) byId.set(item.exercise.id, item.exercise);
  for (const exercise of catalog) byId.set(exercise.id, exercise);
  const planned = draft.exerciseIds.flatMap((id) => byId.get(id) ?? []);

  const edit = (change: (current: PlanDraft) => PlanDraft) => {
    setDraft(change);
    setFeedback((current) => (current?.tone === 'success' ? null : current));
  };

  const save = async () => {
    if (inFlight.current || !dirty || auth.status !== 'authenticated') return;
    inFlight.current = true;
    setSaving(true);
    setFeedback(null);
    const outcome = await replacePlan(auth.session.csrfToken, pet.id, toInput(draft));
    inFlight.current = false;
    setSaving(false);
    switch (outcome.kind) {
      case 'ok':
        // La respuesta canónica del servidor sustituye al borrador y pasa a ser el plan guardado.
        setSaved(outcome.data);
        setDraft(toDraft(outcome.data));
        setFeedback({ tone: 'success', text: 'Plan guardado' });
        break;
      case 'conflict_code':
        setFeedback({ tone: 'error', text: SAVE_ERRORS.limit });
        break;
      case 'not_found':
        setFeedback({ tone: 'error', text: SAVE_ERRORS.notFound, reloadable: true });
        break;
      case 'validation':
        setFeedback({ tone: 'error', text: SAVE_ERRORS.validation });
        break;
      case 'unauthenticated':
        refresh();
        setFeedback({ tone: 'error', text: SAVE_ERRORS.session });
        break;
      default:
        setFeedback({ tone: 'error', text: SAVE_ERRORS.generic });
    }
  };

  const discard = () => {
    setDraft(toDraft(saved));
    setFeedback(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Plan de entrenamiento de {pet.name}
        </h1>
        <p className="text-sm font-medium text-slate-700">
          {draft.exerciseIds.length} / {MAX_PLAN_EXERCISES} ejercicios
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <button
            type="button"
            onClick={() => void save()}
            disabled={!dirty || saving}
            className={buttonClass}
          >
            {saving ? 'Guardando…' : 'Guardar cambios'}
          </button>
          <button
            type="button"
            onClick={discard}
            disabled={!dirty || saving}
            className={secondaryButtonClass}
          >
            Descartar cambios
          </button>
          {dirty && <p className="text-sm text-slate-600">Hay cambios sin guardar</p>}
        </div>

        {feedback !== null && (
          <div className="space-y-3">
            <Alert tone={feedback.tone}>{feedback.text}</Alert>
            {feedback.tone === 'error' && feedback.reloadable === true && (
              <button type="button" onClick={onReload} className={secondaryButtonClass}>
                Recargar datos
              </button>
            )}
          </div>
        )}
      </div>

      <ShiftToggles
        shifts={draft.shifts}
        disabled={saving}
        onChange={(shift, enabled) => edit((current) => setShiftEnabled(current, shift, enabled))}
      />

      <section aria-labelledby="plan-items-title" className="space-y-3">
        <h2 id="plan-items-title" className="text-lg font-semibold">
          Ejercicios del plan
        </h2>
        <PlanList
          exercises={planned}
          disabled={saving}
          onMoveUp={(id) => edit((current) => moveUp(current, id))}
          onMoveDown={(id) => edit((current) => moveDown(current, id))}
          onRemove={(id) => edit((current) => removeExercise(current, id))}
        />
      </section>

      <section aria-labelledby="plan-add-title" className="space-y-3">
        <h2 id="plan-add-title" className="text-lg font-semibold">
          Añadir ejercicios
        </h2>
        <ExercisePicker
          exercises={catalog}
          plannedIds={draft.exerciseIds}
          disabled={saving}
          maxReached={!canAddExercise(draft)}
          onAdd={(id) => edit((current) => addExercise(current, id))}
        />
      </section>

      {guard.open && <UnsavedChangesDialog onStay={guard.stay} onLeave={guard.leave} />}
    </div>
  );
};
