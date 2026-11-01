-- Up Migration
-- Plan de entrenamiento COMÚN a los cuatro turnos. Una sola lista ordenada de ejercicios por mascota
-- (máximo 30 en total); cada ejercicio aparece en los cuatro turnos y el orden es el mismo. Los cuatro
-- estados de activación (pet_training_shifts) siguen siendo independientes y NO se tocan.
--
-- Qué cambia: solo pet_plan_items (configuración). `shift` desaparece de esa tabla.
-- Qué NO cambia: training_logs (puntuaciones e historial, cada una con su turno original, incluidos los
--   registros sin turno) y pet_training_shifts. Esta migración no escribe ni borra nada en ellas.
--
-- Datos existentes (listas distintas por turno): se colapsan en una lista común.
--   * Un ejercicio presente en varios turnos queda UNA sola vez.
--   * Orden común: por la posición MÍNIMA que el ejercicio tenía en cualquiera de sus turnos. Los empates
--     (ejercicios distintos con la misma posición mínima) se resuelven de forma determinista: primero el
--     del turno que va antes (casa, manana, tarde, noche), después por created_at y por id. Las posiciones
--     se renumeran de 0 a n-1 sin huecos.
--   * Si una mascota tiene más de 30 ejercicios DISTINTOS entre todos sus turnos, la migración FALLA
--     (y, al ser transaccional, no cambia nada): no se descarta ninguna información. Habría que decidir
--     qué ejercicios se quedan antes de volver a intentarlo.
--
-- Información que se PIERDE al unificar (no se puede recuperar al revertir):
--   * en qué turnos concretos estaba cada ejercicio (pasa a estar en los cuatro);
--   * el orden propio de cada turno (se sustituye por el orden común);
--   * los ids de las filas duplicadas (se conserva la fila de la posición mínima).
--   Es configuración, no historial: ninguna puntuación se ve afectada.
--
-- El máximo de 30 pasa a ser común y lo refuerza la base de datos: position 0..29 (CHECK existente) y única
-- por mascota (diferible, para poder reordenar dentro de una transacción), y un ejercicio una sola vez.

-- Bloqueo: nadie escribe en el plan mientras se transforma.
LOCK TABLE public.pet_plan_items IN ACCESS EXCLUSIVE MODE;

-- 1. Comprobación previa, antes de tocar nada.
DO $$
DECLARE
  over_limit bigint;
BEGIN
  SELECT count(*) INTO over_limit
  FROM (
    SELECT pet_id
    FROM public.pet_plan_items
    GROUP BY pet_id
    HAVING count(DISTINCT exercise_id) > 30
  ) AS too_many;

  IF over_limit > 0 THEN
    RAISE EXCEPTION
      'No se puede unificar el plan: % mascota(s) tienen más de 30 ejercicios distintos entre sus turnos. No se ha cambiado nada.',
      over_limit;
  END IF;
END
$$;

-- 2. Se retiran las restricciones por turno para poder colapsar y renumerar.
ALTER TABLE public.pet_plan_items DROP CONSTRAINT pet_plan_items_pet_shift_exercise_key;
ALTER TABLE public.pet_plan_items DROP CONSTRAINT pet_plan_items_pet_shift_position_key;
DROP INDEX public.pet_plan_items_pet_shift_position_idx;

-- 3. Una fila por mascota y ejercicio: se conserva la de menor posición (empate: turno anterior, created_at, id).
DELETE FROM public.pet_plan_items i
USING (
  SELECT id,
         row_number() OVER (
           PARTITION BY pet_id, exercise_id
           ORDER BY position,
                    array_position(ARRAY['casa', 'manana', 'tarde', 'noche'], shift),
                    created_at, id
         ) AS copy_rank
  FROM public.pet_plan_items
) AS ranked
WHERE i.id = ranked.id AND ranked.copy_rank > 1;

-- 4. Orden común y sin huecos (0..n-1) por mascota.
UPDATE public.pet_plan_items i
SET position = ranked.new_position
FROM (
  SELECT id,
         (row_number() OVER (
           PARTITION BY pet_id
           ORDER BY position,
                    array_position(ARRAY['casa', 'manana', 'tarde', 'noche'], shift),
                    created_at, id
         ) - 1)::smallint AS new_position
  FROM public.pet_plan_items
) AS ranked
WHERE i.id = ranked.id;

-- 5. El turno deja de formar parte del plan (también desaparece su CHECK).
ALTER TABLE public.pet_plan_items DROP COLUMN shift;

-- 6. Nuevas garantías: un ejercicio una vez por mascota y posición única por mascota (diferible).
ALTER TABLE public.pet_plan_items
  ADD CONSTRAINT pet_plan_items_pet_exercise_key UNIQUE (pet_id, exercise_id);
ALTER TABLE public.pet_plan_items
  ADD CONSTRAINT pet_plan_items_pet_position_key UNIQUE (pet_id, position)
  DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX pet_plan_items_pet_position_idx ON public.pet_plan_items (pet_id, position);

-- Down Migration
-- REVERSIÓN APROXIMADA, no exacta. Las listas por turno originales no se pueden reconstruir: al unificar se
-- perdió en qué turnos estaba cada ejercicio y el orden propio de cada turno (ver arriba). Lo que hace el
-- down es devolver el esquema por turno de forma SEGURA: la lista común actual se copia, con el mismo orden,
-- a los cuatro turnos (casa conserva las filas y sus ids; manana, tarde y noche reciben copias nuevas).
--   * No se pierde ningún ejercicio ni posición del plan actual, y no se borra nada.
--   * No toca training_logs ni pet_training_shifts: puntuaciones, registros sin turno y estados de
--     activación quedan intactos.
--   * No exige que no haya datos (no los destruye): aplicar `up` de nuevo sobre el resultado devuelve la
--     misma lista común.
-- Nunca usar CASCADE aquí: un DROP que dependiera de algo no previsto debe fallar, no arrastrarlo.
LOCK TABLE public.pet_plan_items IN ACCESS EXCLUSIVE MODE;

ALTER TABLE public.pet_plan_items DROP CONSTRAINT pet_plan_items_pet_exercise_key;
ALTER TABLE public.pet_plan_items DROP CONSTRAINT pet_plan_items_pet_position_key;
DROP INDEX public.pet_plan_items_pet_position_idx;

ALTER TABLE public.pet_plan_items ADD COLUMN shift text;
UPDATE public.pet_plan_items SET shift = 'casa';

INSERT INTO public.pet_plan_items (user_id, pet_id, shift, exercise_id, position, created_at)
SELECT i.user_id, i.pet_id, s.shift, i.exercise_id, i.position, i.created_at
FROM public.pet_plan_items i
CROSS JOIN (VALUES ('manana'), ('tarde'), ('noche')) AS s (shift)
WHERE i.shift = 'casa';

ALTER TABLE public.pet_plan_items ALTER COLUMN shift SET NOT NULL;
ALTER TABLE public.pet_plan_items
  ADD CONSTRAINT pet_plan_items_shift_check CHECK (shift IN ('casa', 'manana', 'tarde', 'noche'));
ALTER TABLE public.pet_plan_items
  ADD CONSTRAINT pet_plan_items_pet_shift_exercise_key UNIQUE (pet_id, shift, exercise_id);
ALTER TABLE public.pet_plan_items
  ADD CONSTRAINT pet_plan_items_pet_shift_position_key UNIQUE (pet_id, shift, position)
  DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX pet_plan_items_pet_shift_position_idx
  ON public.pet_plan_items (pet_id, shift, position);
