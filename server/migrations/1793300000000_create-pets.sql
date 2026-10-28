-- Up Migration
-- Fase 2: mascotas de cada usuario.
--
-- * user_id: propietario. ON DELETE CASCADE: al eliminar una cuenta se eliminan sus mascotas.
-- * Las restricciones repiten las reglas de @dog-training/shared (pets.ts) como última defensa.
--   "Fecha de nacimiento no futura" NO se impone aquí (CHECK exige expresiones inmutables): la
--   valida la aplicación.
-- * birth_date es un `date` sin zona horaria; weight_kg, numeric(5,2) (hasta 999,99; el tope real
--   de 150 kg lo fija el CHECK).
-- * updated_at lo mantiene la aplicación (sin trigger), igual que users.updated_at.

CREATE TABLE public.pets (
  id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid         NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  name        text         NOT NULL,
  breed       text,
  birth_date  date,
  weight_kg   numeric(5,2),
  sex         text,
  notes       text,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  updated_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT pets_name_length_check CHECK (char_length(name) BETWEEN 1 AND 60 AND name = btrim(name)),
  CONSTRAINT pets_breed_length_check CHECK (breed IS NULL OR char_length(breed) BETWEEN 1 AND 80),
  CONSTRAINT pets_birth_date_check CHECK (birth_date IS NULL OR birth_date >= DATE '1990-01-01'),
  CONSTRAINT pets_weight_check CHECK (weight_kg IS NULL OR (weight_kg > 0 AND weight_kg <= 150)),
  CONSTRAINT pets_sex_check CHECK (sex IS NULL OR sex IN ('macho', 'hembra')),
  CONSTRAINT pets_notes_length_check CHECK (notes IS NULL OR char_length(notes) <= 2000)
);

-- Listados por usuario y comprobación del límite por usuario; también sirve a la clave foránea.
CREATE INDEX pets_user_id_created_at_idx ON public.pets (user_id, created_at);

-- Down Migration
-- Seguridad: no se elimina nada si hay mascotas (se perderían datos de las personas usuarias). Se
-- bloquea la tabla antes de comprobarlo para que ninguna fila entre entre la comprobación y el
-- borrado. Nunca usar CASCADE aquí.
DO $$
BEGIN
  IF to_regclass('public.pets') IS NOT NULL THEN
    LOCK TABLE public.pets IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public.pets) THEN
      RAISE EXCEPTION 'No se puede revertir: la tabla pets contiene filas.';
    END IF;
  END IF;
END
$$;

DROP TABLE IF EXISTS public.pets;
