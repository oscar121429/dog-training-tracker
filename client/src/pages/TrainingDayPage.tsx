import {
  API_ERROR_CODES,
  TRAINING_SHIFTS,
  TRAINING_SHIFT_LABELS,
  type Pet,
  type TrainingDay,
  type TrainingDayEntry,
  type TrainingShift,
} from '@dog-training/shared';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useRemote, type Remote } from '../auth/useRemote';
import { DayNavigator, formatLongDate } from '../components/training/DayNavigator';
import { DisabledShiftEntryCard } from '../components/training/DisabledShiftEntryCard';
import { ExerciseScoreCard } from '../components/training/ExerciseScoreCard';
import { LegacyLogsSection } from '../components/training/LegacyLogsSection';
import { ReadOnlyEntryCard } from '../components/training/ReadOnlyEntryCard';
import { ShiftTabs, shiftPanelId, shiftTabId } from '../components/training/ShiftTabs';
import { Card, SelectField, buttonClass, secondaryButtonClass } from '../components/ui';
import { UnsavedChangesDialog } from '../components/UnsavedChangesDialog';
import { initialShift, isDateEditable, resolveRouteDate } from '../lib/trainingDate';
import {
  applyDeletedLog,
  canDeleteEntryLog,
  canSaveEntry,
  discardDraft,
  draftFor,
  draftKey,
  initialEditState,
  isEntryDirty,
  isEntryEditable,
  reloadDay,
  splitEntries,
  summarizeDay,
  summarizeShift,
  toScoreInput,
  updateDraft,
  type DayEditState,
} from '../lib/trainingDayEdit';
import {
  applySavedLogKeepingNewerDraft,
  hasEditableChanges,
  pruneUneditableDrafts,
} from '../lib/trainingDaySave';
import {
  trainingChangeDayTexts,
  trainingChangePetTexts,
  trainingDeletingTexts,
  trainingLeaveTexts,
  trainingSavingTexts,
} from '../lib/unsavedChangesTexts';
import { useUnsavedChangesGuard } from '../lib/useUnsavedChangesGuard';
import { getDay, removeScore, scoreExercise } from '../services/day';
import { listPets } from '../services/pets';

// Pantalla «Entrenar» (/app/entrenar/:petId/:fecha?): la persona elige mascota, fecha (DayNavigator) y
// turno (ShiftTabs), ve el día y guarda cada ejercicio por separado.
//
// - La fecha de la ruta se valida con `resolveRouteDate`: sin fecha, hoy; fecha inválida, futura o
//   anterior a 30 días, redirección a hoy con `replace`. «Hoy» es siempre el de Madrid.
// - Instante de referencia (hora del navegador): se renueva al cambiar de mascota, al cambiar de fecha y
//   al pulsar «Recargar el día»; entre esos sucesos no se actualiza solo, aunque pase la medianoche. Las
//   dos primeras renovaciones resuelven de nuevo la fecha de la ruta; la recarga solo recalcula qué
//   fechas son editables y los límites del navegador de fechas, sin navegar ni cambiar la fecha mostrada.
//   Si la fecha deja de ser editable, la pantalla pasa a solo lectura. Sin sincronización de relojes: si
//   el del navegador difiere del del servidor, este puede rechazar con 400 una fecha que aquí es editable.
// - La mascota sale de la ruta (no hay mascota activa persistente).
// - Respuestas obsoletas: `useRemote` descarta el resultado de una petición cuando cambia su clave
//   (mascota + fecha) o la página se desmonta, y mientras el resultado guardado no corresponda a la
//   clave actual el estado es «cargando». Nunca se muestran datos de otra mascota o fecha.
// - Guardado (E5b): cada tarjeta se guarda con su propia petición (`scoreExercise`), en paralelo con
//   las demás y sin bloquearlas. Un conjunto de «guardados en curso» por tarjeta impide los envíos
//   duplicados. Al confirmarse, el registro devuelto se aplica con la forma funcional de `setState` y
//   `applySavedLogKeepingNewerDraft`: solo se retira el borrador de esa tarjeta si coincide con lo
//   guardado, de modo que lo escrito mientras tanto y los demás borradores se conservan. No se
//   recarga el día. Si falla, el borrador se conserva y el error se muestra en la tarjeta; un 404 o un
//   409 ofrecen además una recarga manual del día que mantiene los borradores que siguen siendo
//   editables.
// - Protección: los borradores de todas las tarjetas se agregan en un único «hay cambios» para
//   `useUnsavedChangesGuard` (que solo admite un registro). Protege cambio de fecha, de mascota,
//   enlaces y cierre de sesión, y también los guardados en curso. Cambiar de turno no es una
//   navegación y no pregunta.
// - Cuatro paneles de turno siempre en el DOM (`hidden` los no seleccionados) para que los
//   `aria-controls` de ShiftTabs apunten a elementos existentes.
// - Anuncios: una única región `aria-live="polite"` en la página. Los bloques visibles de carga y aviso
//   no llevan `role`; las tarjetas muestran sus errores con su propia alerta (ExerciseScoreCard).
// - Quitar puntuaciones (E5c): solo en tarjetas editables (ejercicio del plan en turno activo) y con
//   confirmación en la tarjeta. Al borrarse el registro se aplica `applyDeletedLog` y se vuelve a pedir
//   el día (`getDay`) para recuperar el nivel sugerido, aplicándolo con `reloadDay` sobre el estado
//   actual. Si falla el borrado se conserva el registro; si falla solo la recarga, la puntuación sigue
//   quitada y se ofrece recargar a mano. El foco no se pierde cuando desaparece el botón (ver `cardRefs`).
// - Los errores de una tarjeta los anuncia su propia alerta; la región de la página no los repite.

const trainingDayPath = (petId: string, date: string): string =>
  `/app/entrenar/${encodeURIComponent(petId)}/${date}`;

const planPath = (petId: string): string => `/app/mascotas/${encodeURIComponent(petId)}/plan`;

const loadDay = async (petId: string, date: string) =>
  petId === '' ? ({ kind: 'not_found' } as const) : getDay(petId, date);

const NoticeBox = ({ tone, children }: { tone: 'error' | 'info'; children: ReactNode }) => (
  <div
    className={`rounded-lg border px-4 py-3 text-sm ${
      tone === 'error'
        ? 'border-red-200 bg-red-50 text-red-900'
        : 'border-slate-200 bg-slate-50 text-slate-800'
    }`}
  >
    {children}
  </div>
);

const announcementFor = (
  petId: string,
  date: string,
  pets: Remote<Pet[]>,
  day: Remote<TrainingDay>,
  petName: string | undefined,
): string => {
  if (pets.status === 'ready' && pets.data.length === 0) return 'No tienes mascotas todavía.';
  if (petId === '') return '';
  switch (day.status) {
    case 'loading':
      return 'Cargando el entrenamiento…';
    case 'not_found':
      return 'Mascota no encontrada.';
    case 'error':
      return 'No hemos podido cargar el entrenamiento.';
    case 'ready': {
      const { scored, planned } = summarizeDay(day.data);
      return `Entrenamiento${petName ? ` de ${petName}` : ''} del ${formatLongDate(date)} cargado: ${scored} de ${planned} ejercicios puntuados.`;
    }
  }
};

export const TrainingDayPage = () => {
  const { petId = '', fecha } = useParams();
  const navigate = useNavigate();
  // Instante de referencia: se renueva en cada cambio de mascota o de fecha, así «hoy» no se queda
  // atrás si la pantalla pasa abierta la medianoche. Con él se resuelve la fecha de la ruta (`date`).
  const stamp = `${petId}|${fecha ?? ''}`;
  const [clock, setClock] = useState(() => ({ stamp, now: new Date() }));
  if (clock.stamp !== stamp) setClock({ stamp, now: new Date() });
  const { date, redirect } = resolveRouteDate(fecha, clock.now);
  // «Recargar el día» renueva además el instante con el que se decide qué fechas son editables y qué
  // límites tiene el navegador de fechas, SIN cambiar la fecha mostrada ni navegar: si pasó la medianoche
  // y la fecha mostrada ya queda fuera de hoy a 30 días atrás, se queda en solo lectura. Pertenece a la
  // mascota y fecha en que se pidió: al cambiar de contexto se vuelve al instante de `clock`.
  const [refreshed, setRefreshed] = useState<{ stamp: string; now: Date } | null>(null);
  const now = refreshed !== null && refreshed.stamp === stamp ? refreshed.now : clock.now;
  const refreshClock = useCallback(
    (instant: Date) => setRefreshed({ stamp, now: instant }),
    [stamp],
  );

  const pets = useRemote(listPets, 'pets');
  const day = useRemote(() => loadDay(petId, date), `${petId}|${date}`);

  // Anuncio de un suceso de la pantalla (guardado, error, cambio de turno...). Pertenece a la mascota y
  // fecha en que ocurrió: al cambiar de contexto se vuelve al anuncio de carga.
  const [event, setEvent] = useState<{ stamp: string; text: string } | null>(null);
  const announce = useCallback((text: string) => setEvent({ stamp, text }), [stamp]);

  if (redirect) return <Navigate to={trainingDayPath(petId, date)} replace />;

  const petList = pets.state.status === 'ready' ? pets.state.data : [];
  const pet = petList.find((item) => item.id === petId);
  const noPets = pets.state.status === 'ready' && petList.length === 0;
  const message =
    event !== null && event.stamp === stamp
      ? event.text
      : announcementFor(petId, date, pets.state, day.state, pet?.name);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Entrenar</h1>
        <p className="mt-1 text-slate-600">
          {pet ? `Entrenamiento de ${pet.name}` : 'Elige una mascota para ver su entrenamiento.'}
        </p>
      </header>

      {pets.state.status === 'loading' && <p className="text-slate-600">Cargando mascotas…</p>}

      {pets.state.status === 'error' && (
        <div className="space-y-3">
          <NoticeBox tone="error">No hemos podido cargar tus mascotas.</NoticeBox>
          <button type="button" onClick={pets.reload} className={secondaryButtonClass}>
            Reintentar
          </button>
        </div>
      )}

      {noPets && (
        <Card>
          <h2 className="text-xl font-semibold">Aún no tienes mascotas</h2>
          <p className="mt-2 text-slate-600">Añade una mascota para empezar a entrenar.</p>
          <Link to="/app/mascotas/nueva" className={`${buttonClass} mt-4`}>
            Añadir mascota
          </Link>
        </Card>
      )}

      {pets.state.status === 'ready' && !noPets && (
        <SelectField
          id="training-pet"
          label="Mascota"
          value={pet ? pet.id : ''}
          onChange={(event) => {
            if (event.target.value !== '') navigate(trainingDayPath(event.target.value, date));
          }}
        >
          <option value="">Selecciona una mascota</option>
          {petList.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </SelectField>
      )}

      {petId !== '' && !noPets && (
        <>
          <DayNavigator
            date={date}
            now={now}
            onChange={(next) => navigate(trainingDayPath(petId, next))}
          />
          <DayBody
            petId={petId}
            date={date}
            now={now}
            day={day.state}
            onReload={day.reload}
            onRefreshClock={refreshClock}
            announce={announce}
          />
        </>
      )}

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {message}
      </div>
    </div>
  );
};

interface DayBodyProps {
  petId: string;
  date: string;
  now: Date;
  day: Remote<TrainingDay>;
  onReload: () => void;
  onRefreshClock: (instant: Date) => void;
  announce: (text: string) => void;
}

const DayBody = ({ petId, date, now, day, onReload, onRefreshClock, announce }: DayBodyProps) => {
  switch (day.status) {
    case 'loading':
      return (
        <p className="py-10 text-center text-slate-600" aria-busy="true">
          Cargando el entrenamiento…
        </p>
      );
    case 'not_found':
      return (
        <Card>
          <h2 className="text-xl font-semibold">Mascota no encontrada</h2>
          <p className="mt-2 text-slate-600">Esta mascota no existe o ya se ha eliminado.</p>
          <Link to="/app/mascotas" className={`${buttonClass} mt-4`}>
            Ver mis mascotas
          </Link>
        </Card>
      );
    case 'error':
      return (
        <div className="space-y-3">
          <NoticeBox tone="error">
            No hemos podido cargar el entrenamiento. Inténtalo de nuevo.
          </NoticeBox>
          <button type="button" onClick={onReload} className={secondaryButtonClass}>
            Reintentar
          </button>
        </div>
      );
    case 'ready':
      return (
        <DayContent
          petId={petId}
          date={date}
          now={now}
          day={day.data}
          onRefreshClock={onRefreshClock}
          announce={announce}
        />
      );
  }
};

type BusyKind = 'saving' | 'deleting';

// Texto del aviso de cambios sin guardar según lo que se intenta hacer.
const dialogTexts = (petId: string, nextPath: string | null, busy: BusyKind | null) => {
  if (busy === 'saving') return trainingSavingTexts;
  if (busy === 'deleting') return trainingDeletingTexts;
  if (nextPath === null) return trainingLeaveTexts;
  const [, app, section, nextPet] = nextPath.split('/');
  if (app !== 'app' || section !== 'entrenar' || nextPet === undefined) return trainingLeaveTexts;
  return decodeURIComponent(nextPet) === petId ? trainingChangeDayTexts : trainingChangePetTexts;
};

// 401 y 403 llegan juntos como `unauthenticated` (api.ts): el mensaje es neutral. La sesión se vuelve a
// comprobar con `refresh()`, que lleva a /login si ya no es válida.
const AUTH_FAILURE = 'No se ha podido autorizar la operación. Comprueba tu sesión o tus permisos.';

// Mensaje de un guardado fallido y si conviene recargar el día.
const saveFailure = (
  outcome: Exclude<Awaited<ReturnType<typeof scoreExercise>>, { kind: 'ok' }>,
  name: string,
): { text: string; reload: boolean } => {
  switch (outcome.kind) {
    case 'validation': {
      const details = Object.values(outcome.fieldErrors).filter(Boolean).join(' ');
      return {
        text: `Los datos de «${name}» no son válidos.${details ? ` ${details}` : ''} Revísalos e inténtalo de nuevo.`,
        reload: false,
      };
    }
    case 'unauthenticated':
      return {
        text: AUTH_FAILURE,
        reload: false,
      };
    case 'not_found':
      return {
        text: `«${name}» o la mascota ya no están disponibles. Recarga el día para ver el estado actual; tus cambios se conservan.`,
        reload: true,
      };
    case 'conflict_code':
      return outcome.code === API_ERROR_CODES.shiftDisabled
        ? {
            text: 'Este turno se ha desactivado. Recarga el día para ver el estado actual; tus cambios se conservan.',
            reload: true,
          }
        : {
            text: `«${name}» ya no está en el plan de este turno. Recarga el día para ver el estado actual; tus cambios se conservan.`,
            reload: true,
          };
    default:
      return {
        text: `No hemos podido guardar «${name}». Tus cambios se conservan: inténtalo de nuevo.`,
        reload: false,
      };
  }
};

const without = <T,>(record: Readonly<Record<string, T>>, key: string): Record<string, T> => {
  if (!(key in record)) return { ...record };
  const next = { ...record };
  delete next[key];
  return next;
};

interface DayContentProps {
  petId: string;
  date: string;
  now: Date;
  day: TrainingDay;
  onRefreshClock: (instant: Date) => void;
  announce: (text: string) => void;
}

const DayContent = ({ petId, date, now, day, onRefreshClock, announce }: DayContentProps) => {
  const idPrefix = useId();
  // ¿La fecha mostrada sigue dentro del intervalo de registro (hoy y 30 días atrás) para el instante de
  // referencia actual? Si no, el servidor rechazaría guardar y quitar: todo queda en solo lectura.
  const dateEditable = isDateEditable(date, now);
  const { state: auth, refresh } = useAuth();
  const [selected, setSelected] = useState<TrainingShift>(() => initialShift(date, now));
  // Día mostrado y borradores locales (lib/trainingDayEdit.ts). Solo viven mientras se muestra este día.
  const [edit, setEdit] = useState<DayEditState>(() => initialEditState(day));
  const editRef = useRef(edit);
  // Tarjetas con un guardado en curso (clave `turno:ejercicio`) y su último error.
  const [busy, setBusy] = useState<Readonly<Record<string, BusyKind>>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const inFlight = useRef(new Set<string>());
  const mounted = useRef(false);
  // Aviso con recarga manual del día: 'changed' tras un 404 o un 409; 'date' tras un 400 por fecha fuera
  // del intervalo; 'suggestion' si, tras quitar una puntuación, no se pudo recargar el día para
  // actualizar la sugerencia de nivel.
  const [reloadReason, setReloadReason] = useState<'changed' | 'date' | 'suggestion' | null>(null);
  // Elementos de las tarjetas (para el foco) y foco pendiente de aplicar tras el siguiente pintado.
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const pendingFocus = useRef<{ key: string; target: 'remove' | 'level' } | null>(null);
  const [reloading, setReloading] = useState(false);
  const [reloadNotice, setReloadNotice] = useState<string | null>(null);

  useEffect(() => {
    editRef.current = edit;
  });
  // Foco tras quitar una puntuación: el botón desaparece al confirmar y el foco se llevó a la tarjeta.
  // Cuando la operación acaba, va a «Nivel» (si se quitó) o de vuelta a «Quitar puntuación» (si falló),
  // salvo que la persona ya lo haya movido a otro sitio.
  useEffect(() => {
    const pending = pendingFocus.current;
    if (pending === null) return;
    pendingFocus.current = null;
    const wrapper = cardRefs.current.get(pending.key);
    if (!wrapper) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && !wrapper.contains(active)) return;
    const target =
      pending.target === 'remove'
        ? wrapper.querySelector<HTMLElement>('button[aria-label^="Quitar puntuación"]')
        : wrapper.querySelector<HTMLElement>('select');
    (target ?? wrapper).focus();
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const busyKinds = Object.values(busy);
  const busyKind: BusyKind | null = busyKinds.includes('saving')
    ? 'saving'
    : busyKinds.includes('deleting')
      ? 'deleting'
      : null;
  const guard = useUnsavedChangesGuard(hasEditableChanges(edit, dateEditable) || busyKind !== null);

  const clearError = (key: string) => setErrors((current) => without(current, key));

  const save = async (shift: TrainingShift, entry: TrainingDayEntry) => {
    const { exercise } = entry;
    const key = draftKey(shift, exercise.id);
    if (inFlight.current.has(key) || auth.status !== 'authenticated') return;
    if (!canSaveEntry(edit, shift, exercise.id, dateEditable)) return;
    const input = toScoreInput(entry, draftFor(edit.drafts, shift, entry));
    if (input === null) return;

    inFlight.current.add(key);
    setBusy((current) => ({ ...current, [key]: 'saving' }));
    clearError(key);
    announce(`Guardando ${exercise.name}…`);

    const outcome = await scoreExercise(
      auth.session.csrfToken,
      { petId, date, shift, exerciseId: exercise.id },
      input,
    );
    inFlight.current.delete(key);
    if (!mounted.current) return;
    setBusy((current) => without(current, key));

    if (outcome.kind === 'ok') {
      setEdit((current) => applySavedLogKeepingNewerDraft(current, outcome.data));
      announce(`${exercise.name} guardado.`);
      return;
    }
    if (outcome.kind === 'unauthenticated') refresh();
    const failure = saveFailure(outcome, exercise.name);
    setErrors((current) => ({ ...current, [key]: failure.text }));
    if (failure.reload) setReloadReason('changed');
    // El error ya lo anuncia la alerta de la tarjeta: se vacía el anuncio de «Guardando…» para no
    // repetirlo.
    announce('');
  };

  // Quitar la puntuación guardada de una tarjeta (DELETE específico de «Entrenar», con las mismas reglas
  // que el guardado) y recargar el día para recuperar el nivel sugerido. Si falla, el registro y el
  // borrador se conservan.
  const remove = async (shift: TrainingShift, entry: TrainingDayEntry) => {
    const { exercise, log } = entry;
    const key = draftKey(shift, exercise.id);
    const shiftView = edit.day.shifts.find((item) => item.shift === shift);
    if (log === null || shiftView === undefined) return;
    if (inFlight.current.has(key) || auth.status !== 'authenticated') return;
    if (!canDeleteEntryLog(shiftView, entry, dateEditable)) return;

    inFlight.current.add(key);
    setBusy((state) => ({ ...state, [key]: 'deleting' }));
    clearError(key);
    announce(`Quitando la puntuación de ${exercise.name}…`);

    const outcome = await removeScore(auth.session.csrfToken, {
      petId,
      date,
      shift,
      exerciseId: exercise.id,
    });
    inFlight.current.delete(key);
    if (!mounted.current) return;
    pendingFocus.current = { key, target: outcome.kind === 'ok' ? 'level' : 'remove' };
    setBusy((state) => without(state, key));

    if (outcome.kind === 'ok') {
      setEdit((state) => applyDeletedLog(state, log.id));
      announce(`Puntuación de ${exercise.name} quitada.`);
      void refreshAfterDelete();
      return;
    }
    if (outcome.kind === 'unauthenticated') refresh();
    const text =
      outcome.kind === 'unauthenticated'
        ? AUTH_FAILURE
        : outcome.kind === 'not_found'
          ? `El registro de «${exercise.name}» o la mascota ya no están disponibles. Recarga el día para ver el estado actual; tus cambios se conservan.`
          : outcome.kind === 'validation'
            ? // El único 400 posible es la fecha fuera de hoy a 30 días atrás (p. ej. tras pasar la
              // medianoche con la pantalla abierta): reintentar seguiría fallando.
              `La fecha de «${exercise.name}» ya no está disponible: solo se pueden modificar las puntuaciones de hoy y de los 30 días anteriores. No se ha quitado la puntuación. Recarga el día para ver el estado actual.`
            : outcome.kind === 'conflict_code'
              ? outcome.code === API_ERROR_CODES.shiftDisabled
                ? 'Este turno se ha desactivado, así que no se puede quitar la puntuación. Recarga el día para ver el estado actual; tus cambios se conservan.'
                : `«${exercise.name}» ya no está en el plan de este turno, así que no se puede quitar la puntuación aquí. Recarga el día para ver el estado actual; tus cambios se conservan.`
              : `No hemos podido quitar la puntuación de «${exercise.name}». Se conserva el registro: inténtalo de nuevo.`;
    setErrors((state) => ({ ...state, [key]: text }));
    if (
      outcome.kind === 'not_found' ||
      outcome.kind === 'conflict_code' ||
      outcome.kind === 'validation'
    ) {
      setReloadReason(outcome.kind === 'validation' ? 'date' : 'changed');
    }
    announce('');
  };

  // Tras quitar una puntuación, el servidor recalcula el nivel sugerido: se vuelve a pedir el día y se
  // aplica sobre el estado ACTUAL (forma funcional), de modo que los borradores de otras tarjetas y lo
  // escrito mientras tanto se conservan. `reloadDay` ignora un día de otra fecha, y esta pantalla está
  // ligada a una mascota y una fecha: si se cambia de contexto, o se abandona, la respuesta se descarta.
  const refreshAfterDelete = async () => {
    const outcome = await getDay(petId, date);
    if (!mounted.current) return;
    if (outcome.kind === 'ok') {
      setEdit((state) => reloadDay(state, outcome.data));
      setReloadReason((reason) => (reason === 'suggestion' ? null : reason));
      return;
    }
    if (outcome.kind === 'unauthenticated') refresh();
    setReloadReason('suggestion');
    announce(
      'La puntuación se ha quitado, pero no se ha podido actualizar la sugerencia de nivel.',
    );
  };

  const reload = async () => {
    if (reloading) return;
    setReloading(true);
    setReloadNotice(null);
    announce('Recargando el día…');
    // Renueva el instante de referencia (Europe/Madrid): si pasó la medianoche, se recalcula qué fechas
    // son editables. Se hace al empezar, porque la hora real no depende de la respuesta del servidor.
    const instant = new Date();
    onRefreshClock(instant);
    const editable = isDateEditable(date, instant);
    const outcome = await getDay(petId, date);
    if (!mounted.current) return;
    setReloading(false);
    if (outcome.kind !== 'ok') {
      if (outcome.kind === 'unauthenticated') refresh();
      const text =
        outcome.kind === 'not_found'
          ? 'La mascota ya no existe.'
          : 'No hemos podido recargar el día. Inténtalo de nuevo; tus cambios se conservan.';
      setReloadNotice(text);
      announce(text);
      return;
    }
    // Se conservan los borradores que siguen difiriendo de lo guardado y que se pueden editar. Si la fecha
    // ya no es editable, ninguno lo es y se descartan todos; los registros guardados no se tocan.
    const { discarded } = pruneUneditableDrafts(reloadDay(editRef.current, outcome.data), editable);
    setEdit((current) => pruneUneditableDrafts(reloadDay(current, outcome.data), editable).state);
    setErrors({});
    setReloadReason(null);
    const dropped =
      discarded > 0
        ? `Se han descartado los cambios de ${discarded} ${
            discarded === 1 ? 'ejercicio que ya no se puede' : 'ejercicios que ya no se pueden'
          } editar.`
        : '';
    const text = editable
      ? discarded > 0
        ? `Día recargado. ${dropped}`
        : 'Día recargado. Tus cambios sin guardar se conservan.'
      : `Día recargado. Esta fecha ya no está entre hoy y los 30 días anteriores, así que se muestra solo para consultar.${dropped ? ` ${dropped}` : ''}`;
    setReloadNotice(!editable || discarded > 0 ? text : null);
    announce(text);
  };

  const selectShift = (shift: TrainingShift) => {
    setSelected(shift);
    const view = edit.day.shifts.find((item) => item.shift === shift);
    if (view) {
      const { scored, pending } = summarizeShift(view);
      announce(
        `Turno ${TRAINING_SHIFT_LABELS[shift]}${view.enabled ? '' : ' (desactivado)'}: ${scored} puntuados, ${pending} pendientes.`,
      );
    }
  };

  const current = edit.day;

  return (
    <div className="space-y-6">
      {reloadReason !== null && (
        <NoticeBox tone="info">
          <p>
            {reloadReason === 'suggestion'
              ? 'La puntuación se ha quitado, pero no se ha podido actualizar la sugerencia de nivel. Tus cambios sin guardar se conservan.'
              : reloadReason === 'date'
                ? 'La fecha ya no está disponible para modificar puntuaciones. Al recargar, el día pasará a ser de solo consulta y se descartarán los cambios sin guardar de esta fecha.'
                : 'El estado del día ha cambiado en el servidor. Tus cambios sin guardar se conservan.'}
          </p>
          <button
            type="button"
            onClick={() => void reload()}
            disabled={reloading}
            className={`${secondaryButtonClass} mt-3`}
          >
            {reloading ? 'Recargando…' : 'Recargar el día'}
          </button>
        </NoticeBox>
      )}
      {reloadNotice !== null && <NoticeBox tone="info">{reloadNotice}</NoticeBox>}

      <ShiftTabs
        shifts={current.shifts}
        selected={selected}
        idPrefix={idPrefix}
        onSelect={selectShift}
      />

      {TRAINING_SHIFTS.map((shiftName) => {
        const shift = current.shifts.find((item) => item.shift === shiftName);
        if (!shift) return null;
        const { planned, retired } = splitEntries(shift);
        return (
          <div
            key={shiftName}
            role="tabpanel"
            id={shiftPanelId(idPrefix, shiftName)}
            aria-labelledby={shiftTabId(idPrefix, shiftName)}
            hidden={shiftName !== selected}
            className="space-y-4"
          >
            <h2 className="text-lg font-semibold text-slate-900">
              {TRAINING_SHIFT_LABELS[shiftName]}
            </h2>

            {!dateEditable && (
              <NoticeBox tone="info">
                Esta fecha ya no está entre hoy y los 30 días anteriores: puedes consultarla, pero
                no modificar puntuaciones desde aquí. Las antiguas se corrigen desde el Historial.
              </NoticeBox>
            )}

            {!shift.enabled && (
              <NoticeBox tone="info">
                Este turno está desactivado: puedes consultarlo, pero no registrar puntuaciones.{' '}
                <Link to={planPath(petId)} className="font-medium underline underline-offset-2">
                  Activarlo en el plan
                </Link>
              </NoticeBox>
            )}

            {planned.length === 0 && retired.length === 0 && (
              <NoticeBox tone="info">
                No hay ejercicios en este turno.{' '}
                <Link to={planPath(petId)} className="font-medium underline underline-offset-2">
                  Editar el plan
                </Link>
              </NoticeBox>
            )}

            {planned.map((entry) => {
              const key = draftKey(shiftName, entry.exercise.id);
              return isEntryEditable(shift, entry, dateEditable) ? (
                // El contenedor admite foco programático: al confirmar «Quitar puntuación» el botón
                // desaparece y el foco se lleva aquí hasta que acaba la operación.
                <div
                  key={entry.exercise.id}
                  tabIndex={-1}
                  ref={(element) => {
                    if (element) cardRefs.current.set(key, element);
                    else cardRefs.current.delete(key);
                  }}
                  className="rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
                >
                  <ExerciseScoreCard
                    entry={entry}
                    draft={draftFor(edit.drafts, shiftName, entry)}
                    dirty={isEntryDirty(edit, shiftName, entry.exercise.id)}
                    canDelete={canDeleteEntryLog(shift, entry, dateEditable)}
                    status={busy[key] ?? 'idle'}
                    error={errors[key]}
                    onChange={(patch) => {
                      clearError(key);
                      setEdit((state) => updateDraft(state, shiftName, entry.exercise.id, patch));
                    }}
                    onSave={() => void save(shiftName, entry)}
                    onDiscard={() => {
                      clearError(key);
                      setEdit((state) => discardDraft(state, shiftName, entry.exercise.id));
                    }}
                    onDelete={() => {
                      cardRefs.current.get(key)?.focus();
                      void remove(shiftName, entry);
                    }}
                  />
                </div>
              ) : (
                <DisabledShiftEntryCard key={entry.exercise.id} entry={entry} />
              );
            })}

            {retired.length > 0 && (
              <section className="space-y-3" aria-label="Ejercicios retirados del plan">
                <p className="text-sm text-slate-600">
                  Ejercicios que ya no están en el plan pero tienen un registro en este turno.
                </p>
                {retired.map((entry) => (
                  <ReadOnlyEntryCard key={entry.exercise.id} entry={entry} />
                ))}
              </section>
            )}
          </div>
        );
      })}

      <LegacyLogsSection logs={current.legacyLogs} />

      {guard.open && (
        <UnsavedChangesDialog
          onStay={guard.stay}
          onLeave={guard.leave}
          {...dialogTexts(petId, guard.nextPath, busyKind)}
        />
      )}
    </div>
  );
};
