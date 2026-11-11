-- Up Migration
-- Fotografía de perfil de cada mascota. Migración ADITIVA: no toca `pets` ni ningún dato existente.
--
-- * Tabla independiente: la imagen (bytea, <= 512 KB) no viaja nunca en las consultas de mascotas; el
--   listado solo lee `updated_at` (versión de la URL) mediante una subconsulta.
-- * Una fotografía por mascota (pet_id es la clave primaria): reemplazar es un UPSERT.
-- * Propiedad: (pet_id, user_id) -> pets (id, user_id), la restricción UNIQUE que ya existe
--   (pets_id_user_id_key). Así la base de datos impide una fotografía de un usuario sobre la mascota de
--   otro. ON DELETE CASCADE: al eliminar la mascota (o la cuenta) se elimina su fotografía.
-- * Los CHECK repiten las reglas de @dog-training/shared (petPhoto.ts) como última defensa: tipos
--   JPEG/PNG/WebP, tamaño máximo 512 KB, lado entre 64 y 1024 px y cuadrada. byte_size debe coincidir con
--   la longitud real de los datos.
-- * updated_at lo mantiene la aplicación (sin trigger), igual que en las demás tablas.

CREATE TABLE public.pet_photos (
  pet_id        uuid         PRIMARY KEY,
  user_id       uuid         NOT NULL,
  content_type  text         NOT NULL,
  byte_size     integer      NOT NULL,
  width         integer      NOT NULL,
  height        integer      NOT NULL,
  data          bytea        NOT NULL,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT pet_photos_pet_owner_fkey
    FOREIGN KEY (pet_id, user_id) REFERENCES public.pets (id, user_id) ON DELETE CASCADE,
  CONSTRAINT pet_photos_content_type_check
    CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT pet_photos_size_check
    CHECK (byte_size > 0 AND byte_size <= 524288 AND byte_size = octet_length(data)),
  CONSTRAINT pet_photos_dimensions_check
    CHECK (width BETWEEN 64 AND 1024 AND height = width)
);

-- Consultas de propiedad (por usuario y mascota).
CREATE INDEX pet_photos_user_id_idx ON public.pet_photos (user_id);

-- Down Migration
-- Seguridad: no se elimina nada si hay fotografías (se perderían datos de las personas usuarias). Se
-- bloquea la tabla antes de comprobarlo para que ninguna fila entre entre la comprobación y el borrado.
-- Nunca usar CASCADE aquí.
DO $$
BEGIN
  IF to_regclass('public.pet_photos') IS NOT NULL THEN
    LOCK TABLE public.pet_photos IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public.pet_photos) THEN
      RAISE EXCEPTION 'No se puede revertir: la tabla pet_photos contiene filas.';
    END IF;
  END IF;
END
$$;

DROP TABLE IF EXISTS public.pet_photos;
