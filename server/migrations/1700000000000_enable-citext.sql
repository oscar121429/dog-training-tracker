-- Up Migration
-- Migración inicial mínima: valida el sistema de migraciones y habilita
-- citext (emails sin distinguir mayúsculas, necesario en fases posteriores).
CREATE EXTENSION IF NOT EXISTS citext;

-- Down Migration
-- Seguridad: citext no se elimina si alguna tabla tiene columnas de ese tipo.
-- Nunca usar CASCADE aquí: borraría esas columnas y sus datos.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    WHERE a.atttypid = to_regtype('citext')
      AND NOT a.attisdropped
      AND c.relkind IN ('r', 'p', 'm')
  ) THEN
    RAISE EXCEPTION 'No se puede eliminar citext: existen columnas que lo usan. Revierte primero las migraciones que las crean.';
  END IF;
END
$$;

DROP EXTENSION IF EXISTS citext;
