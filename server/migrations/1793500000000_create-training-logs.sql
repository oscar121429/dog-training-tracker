-- Up Migration
-- Fase 4: registros (sesiones) de entrenamiento.
--
-- * Una sesión pertenece a un usuario (user_id), a una mascota suya (pet_id) y a un NIVEL de un
--   ejercicio (level_id). El ejercicio se deriva del nivel (exercise_levels.exercise_id): no se guarda
--   aparte para que no puedan existir combinaciones ejercicio/nivel incoherentes.
-- * Integridad mascota-usuario en la propia base de datos: pets recibe UNIQUE (id, user_id) (aditivo; no
--   cambia ninguna FK existente, que siguen apuntando a pets.id) y training_logs referencia
--   (pet_id, user_id) -> pets (id, user_id). Una sesión no puede apuntar a la mascota de otra persona
--   ni siquiera por un fallo del código. ON DELETE CASCADE: al eliminar una mascota se elimina su
--   historial (la interfaz lo avisa antes de confirmar). Como la FK usa las dos columnas, una
--   combinación de claves incorrecta no puede borrar sesiones de otra mascota o de otro usuario.
-- * level_id -> exercise_levels (id) SIN cascada (ON DELETE NO ACTION): no se puede eliminar un nivel
--   ni un ejercicio con sesiones; la base de datos es la última barrera y la API devuelve 409
--   EXERCISE_IN_USE. Se usa NO ACTION y no RESTRICT a propósito: al eliminar una cuenta, PostgreSQL
--   elimina en cascada sus sesiones, sus mascotas y sus ejercicios en una misma sentencia, y NO ACTION
--   comprueba la restricción al final de la sentencia (RESTRICT fallaría según el orden de borrado).
-- * La base de datos NO comprueba que level_id sea un nivel accesible para el usuario (predefinido o de
--   un ejercicio propio): lo garantiza el repositorio con INSERT ... SELECT / UPDATE ... WHERE EXISTS.
-- * trained_on es un `date` (día de calendario en Europe/Madrid, sin zona horaria). El intervalo
--   permitido (de hace 30 días a hoy) depende del reloj y no se puede expresar como CHECK; lo valida el
--   servidor (shared/src/trainingDates.ts).
-- * Se permiten varias sesiones de la misma mascota, ejercicio y nivel el mismo día: NO hay restricción
--   de unicidad por día.
-- * updated_at lo mantiene la aplicación (sin trigger), igual que en las demás tablas.

ALTER TABLE public.pets ADD CONSTRAINT pets_id_user_id_key UNIQUE (id, user_id);

CREATE TABLE public.training_logs (
  id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid         NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  pet_id      uuid         NOT NULL,
  level_id    uuid         NOT NULL,
  trained_on  date         NOT NULL,
  score       smallint     NOT NULL,
  notes       text,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  updated_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT training_logs_pet_owner_fkey
    FOREIGN KEY (pet_id, user_id) REFERENCES public.pets (id, user_id) ON DELETE CASCADE,
  CONSTRAINT training_logs_level_id_fkey
    FOREIGN KEY (level_id) REFERENCES public.exercise_levels (id) ON DELETE NO ACTION,
  CONSTRAINT training_logs_score_check CHECK (score BETWEEN 0 AND 4),
  CONSTRAINT training_logs_notes_length_check CHECK (notes IS NULL OR char_length(notes) <= 1000)
);

-- Historial de una persona, de la más reciente a la más antigua (orden estable de la paginación).
CREATE INDEX training_logs_user_history_idx
  ON public.training_logs (user_id, trained_on DESC, created_at DESC, id DESC);

-- Historial de una mascota; también sirve a la clave foránea (pet_id, user_id).
CREATE INDEX training_logs_pet_history_idx
  ON public.training_logs (pet_id, user_id, trained_on DESC);

-- Sesiones de un nivel (filtro por ejercicio y comprobación de «nivel en uso»).
CREATE INDEX training_logs_level_id_idx ON public.training_logs (level_id);

-- Down Migration
-- Seguridad: no se elimina nada si hay sesiones (se perderían datos de las personas usuarias). Se
-- bloquea la tabla antes de comprobarlo para que ninguna fila entre entre la comprobación y el borrado.
-- Nunca usar CASCADE aquí. La restricción añadida a pets se retira después de eliminar la tabla que la
-- usa.
DO $$
BEGIN
  IF to_regclass('public.training_logs') IS NOT NULL THEN
    LOCK TABLE public.training_logs IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public.training_logs) THEN
      RAISE EXCEPTION 'No se puede revertir: la tabla training_logs contiene filas.';
    END IF;
  END IF;
END
$$;

DROP TABLE IF EXISTS public.training_logs;
ALTER TABLE IF EXISTS public.pets DROP CONSTRAINT IF EXISTS pets_id_user_id_key;
