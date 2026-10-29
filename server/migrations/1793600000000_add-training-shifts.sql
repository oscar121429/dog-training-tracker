-- Up Migration
-- Planificación diaria por mascota y turno (casa, manana, tarde, noche). Migración ADITIVA.
--
-- * pet_training_shifts: una fila por mascota y turno con su estado (enabled). Desactivar un turno solo
--   cambia `enabled`: su lista de ejercicios y su historial se conservan.
-- * pet_plan_items: la lista ordenada de ejercicios de cada turno de una mascota (configuración). Un
--   ejercicio solo puede estar una vez en cada turno, pero sí en varios turnos de la misma mascota. El
--   máximo de 30 por turno se refuerza aquí (position 0..29 y única por turno) además de en el backend.
--   Quitar un ejercicio del plan borra solo su fila: NO hay clave foránea entre el plan y training_logs,
--   así que el historial no se toca. Al eliminar un ejercicio, sus filas del plan se eliminan en cascada
--   (el ejercicio no se puede eliminar si tiene registros: lo impide la FK de training_logs).
-- * Propiedad: las dos tablas nuevas referencian (pet_id, user_id) -> pets (id, user_id), la restricción
--   UNIQUE que añadió la migración de training_logs. La base de datos no puede comprobar que el ejercicio
--   sea accesible para el usuario (predefinido o propio): lo garantiza el repositorio, como hoy.
-- * training_logs: se añade `exercise_id` (antes se obtenía a través de level_id), se rellena con la
--   relación real de exercise_levels y pasa a NOT NULL. La FK simple de level_id se sustituye por una FK
--   compuesta (level_id, exercise_id) -> exercise_levels (id, exercise_id): el nivel pertenece siempre al
--   ejercicio indicado. Se mantiene ON DELETE NO ACTION (no se pueden eliminar niveles ni ejercicios con
--   registros). Se añade `shift`, NULABLE: los registros existentes conservan todos sus datos y quedan con
--   shift = NULL («sin turno»); a ninguno se le asigna un turno.
-- * Un índice único PARCIAL permite una sola puntuación por mascota, ejercicio, fecha y turno cuando hay
--   turno; no impide el mismo ejercicio en varios turnos y no afecta a los registros sin turno.
-- * Esta migración y el código que la usa deben desplegarse juntos: tras ella, training_logs.exercise_id
--   es obligatorio y las inserciones del código anterior (que no lo informan) fallarían.
-- * Las mascotas que ya existen reciben sus cuatro turnos activos, sin elementos de plan. Las mascotas
--   nuevas recibirán los suyos en el alta (código posterior).
-- * updated_at lo mantiene la aplicación (sin trigger), igual que en las demás tablas.

-- 1. Turnos de cada mascota.
CREATE TABLE public.pet_training_shifts (
  pet_id      uuid         NOT NULL,
  user_id     uuid         NOT NULL,
  shift       text         NOT NULL,
  enabled     boolean      NOT NULL DEFAULT true,
  updated_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT pet_training_shifts_pkey PRIMARY KEY (pet_id, shift),
  CONSTRAINT pet_training_shifts_pet_owner_fkey
    FOREIGN KEY (pet_id, user_id) REFERENCES public.pets (id, user_id) ON DELETE CASCADE,
  CONSTRAINT pet_training_shifts_shift_check
    CHECK (shift IN ('casa', 'manana', 'tarde', 'noche'))
);

-- 2. Ejercicios de cada turno.
CREATE TABLE public.pet_plan_items (
  id           uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid         NOT NULL,
  pet_id       uuid         NOT NULL,
  shift        text         NOT NULL,
  exercise_id  uuid         NOT NULL REFERENCES public.exercises (id) ON DELETE CASCADE,
  position     smallint     NOT NULL,
  created_at   timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT pet_plan_items_pet_owner_fkey
    FOREIGN KEY (pet_id, user_id) REFERENCES public.pets (id, user_id) ON DELETE CASCADE,
  CONSTRAINT pet_plan_items_shift_check
    CHECK (shift IN ('casa', 'manana', 'tarde', 'noche')),
  -- Como máximo 30 ejercicios por turno (posiciones 0 a 29, sin repetir).
  CONSTRAINT pet_plan_items_position_check CHECK (position BETWEEN 0 AND 29),
  CONSTRAINT pet_plan_items_pet_shift_exercise_key UNIQUE (pet_id, shift, exercise_id),
  -- Diferible: al reordenar dentro de una transacción, dos filas pueden intercambiar posiciones; la
  -- unicidad se comprueba al confirmar. (Una restricción diferible no puede ser árbitro de ON CONFLICT:
  -- el árbitro será (pet_id, shift, exercise_id).)
  CONSTRAINT pet_plan_items_pet_shift_position_key UNIQUE (pet_id, shift, position)
    DEFERRABLE INITIALLY DEFERRED
);

-- Listado del plan de una mascota por turno y orden; las filas se identifican por (pet_id, shift, ...).
CREATE INDEX pet_plan_items_pet_shift_position_idx
  ON public.pet_plan_items (pet_id, shift, position);

-- Localiza las filas de un ejercicio (borrado en cascada al eliminar el ejercicio).
CREATE INDEX pet_plan_items_exercise_id_idx ON public.pet_plan_items (exercise_id);

-- 3. Ampliación de training_logs.
-- 3.1 Clave única compuesta necesaria para la FK (nivel, ejercicio). Es redundante con la clave primaria
--     (id) y solo aporta la pareja referenciable.
ALTER TABLE public.exercise_levels
  ADD CONSTRAINT exercise_levels_id_exercise_id_key UNIQUE (id, exercise_id);

-- 3.2 exercise_id, primero NULABLE.
ALTER TABLE public.training_logs ADD COLUMN exercise_id uuid;

-- 3.3 Relleno con la relación real y comprobación: si algún registro no se pudiera relacionar con un
--     ejercicio, la migración falla con un error claro (no se borra ni se altera nada en silencio). Solo se
--     escribe exercise_id: fechas, puntuaciones, observaciones, identificadores y marcas temporales no se
--     tocan.
DO $$
DECLARE
  unmatched bigint;
BEGIN
  UPDATE public.training_logs t
  SET exercise_id = l.exercise_id
  FROM public.exercise_levels l
  WHERE l.id = t.level_id;

  SELECT count(*) INTO unmatched FROM public.training_logs WHERE exercise_id IS NULL;
  IF unmatched > 0 THEN
    RAISE EXCEPTION
      'No se puede migrar: % registros de training_logs no se pueden relacionar con un ejercicio.',
      unmatched;
  END IF;
END
$$;

-- 3.4 Solo tras verificar el relleno, exercise_id pasa a ser obligatorio.
ALTER TABLE public.training_logs ALTER COLUMN exercise_id SET NOT NULL;

-- 3.5 FK compuesta (nivel, ejercicio): el nivel pertenece al ejercicio. NO ACTION, como la anterior. Se
--     añade antes de retirar la simple para no dejar ningún instante sin protección.
ALTER TABLE public.training_logs
  ADD CONSTRAINT training_logs_level_exercise_fkey
  FOREIGN KEY (level_id, exercise_id)
  REFERENCES public.exercise_levels (id, exercise_id) ON DELETE NO ACTION;
ALTER TABLE public.training_logs DROP CONSTRAINT training_logs_level_id_fkey;

-- 3.6 shift, NULABLE: NULL = registro sin turno (heredado o creado sin turno).
ALTER TABLE public.training_logs ADD COLUMN shift text;
ALTER TABLE public.training_logs
  ADD CONSTRAINT training_logs_shift_check
  CHECK (shift IS NULL OR shift IN ('casa', 'manana', 'tarde', 'noche'));

-- 3.7 Una sola puntuación por mascota, ejercicio, fecha y turno (solo con turno).
CREATE UNIQUE INDEX training_logs_shift_slot_key
  ON public.training_logs (pet_id, exercise_id, trained_on, shift)
  WHERE shift IS NOT NULL;

-- 3.8 Consulta diaria por mascota, fecha y turno.
CREATE INDEX training_logs_pet_day_idx
  ON public.training_logs (pet_id, trained_on, shift);

-- 3.9 Último nivel utilizado por una mascota con un ejercicio.
CREATE INDEX training_logs_pet_exercise_recent_idx
  ON public.training_logs (pet_id, exercise_id, trained_on DESC, created_at DESC);

-- 4. Las mascotas existentes reciben sus cuatro turnos activos (sin elementos de plan).
INSERT INTO public.pet_training_shifts (pet_id, user_id, shift, enabled)
SELECT p.id, p.user_id, s.shift, true
FROM public.pets p
CROSS JOIN (VALUES ('casa'), ('manana'), ('tarde'), ('noche')) AS s (shift)
ON CONFLICT (pet_id, shift) DO NOTHING;

-- Down Migration
-- Seguridad: la reversión se niega a ejecutarse si se perdería información de las personas usuarias:
--   * elementos del plan (pet_plan_items),
--   * registros asociados a un turno (training_logs.shift no nulo),
--   * turnos desactivados (pet_training_shifts con enabled = false: configuración elegida).
-- Las filas de turnos que están todas activas son la configuración por defecto y se pueden volver a
-- crear, así que no impiden la reversión. Los registros SIN turno se conservan íntegros, con todos sus
-- datos; exercise_id se elimina porque se puede volver a obtener a partir de level_id.
-- Se bloquean las tablas antes de comprobarlo para que ninguna fila entre entre la comprobación y el
-- borrado. Nunca usar CASCADE aquí: un DROP que dependiera de algo no previsto debe fallar, no arrastrarlo.
DO $$
BEGIN
  IF to_regclass('public.pet_plan_items') IS NOT NULL THEN
    LOCK TABLE public.pet_plan_items IN ACCESS EXCLUSIVE MODE;
  END IF;
  IF to_regclass('public.pet_training_shifts') IS NOT NULL THEN
    LOCK TABLE public.pet_training_shifts IN ACCESS EXCLUSIVE MODE;
  END IF;
  IF to_regclass('public.training_logs') IS NOT NULL THEN
    LOCK TABLE public.training_logs IN ACCESS EXCLUSIVE MODE;
  END IF;

  IF to_regclass('public.pet_plan_items') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.pet_plan_items) THEN
    RAISE EXCEPTION 'No se puede revertir: la tabla pet_plan_items contiene elementos del plan.';
  END IF;

  IF to_regclass('public.pet_training_shifts') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.pet_training_shifts WHERE enabled = false) THEN
    RAISE EXCEPTION 'No se puede revertir: hay turnos desactivados en pet_training_shifts.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'training_logs' AND column_name = 'shift'
  ) AND EXISTS (SELECT 1 FROM public.training_logs WHERE shift IS NOT NULL) THEN
    RAISE EXCEPTION 'No se puede revertir: training_logs contiene registros asociados a un turno.';
  END IF;
END
$$;

-- Primero se restablece la FK simple de level_id; después se retira la compuesta y las columnas nuevas.
ALTER TABLE public.training_logs
  ADD CONSTRAINT training_logs_level_id_fkey
  FOREIGN KEY (level_id) REFERENCES public.exercise_levels (id) ON DELETE NO ACTION;
ALTER TABLE public.training_logs DROP CONSTRAINT IF EXISTS training_logs_level_exercise_fkey;

DROP INDEX IF EXISTS public.training_logs_pet_exercise_recent_idx;
DROP INDEX IF EXISTS public.training_logs_pet_day_idx;
DROP INDEX IF EXISTS public.training_logs_shift_slot_key;

ALTER TABLE public.training_logs DROP CONSTRAINT IF EXISTS training_logs_shift_check;
ALTER TABLE public.training_logs DROP COLUMN IF EXISTS shift;
ALTER TABLE public.training_logs DROP COLUMN IF EXISTS exercise_id;

ALTER TABLE public.exercise_levels DROP CONSTRAINT IF EXISTS exercise_levels_id_exercise_id_key;

DROP TABLE IF EXISTS public.pet_plan_items;
DROP TABLE IF EXISTS public.pet_training_shifts;
