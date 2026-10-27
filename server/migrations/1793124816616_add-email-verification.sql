-- Up Migration
-- Fase 1, Etapa 5: verificación de correo electrónico.
--
-- * users.email_verified_at: nulo = cuenta sin verificar. Las cuentas existentes quedan SIN verificar
--   (es el valor seguro por defecto: no se da por verificado ningún correo que no se haya confirmado).
-- * email_verification_tokens: solo se guarda el SHA-256 (32 bytes) del token; el token en claro solo
--   existe en el correo enviado. Un token es de un solo uso (consumed_at) y caduca (expires_at, que
--   fija el servidor con el reloj de PostgreSQL: 24 horas).
--
-- Reglas que NO impone la base de datos y aplica el código del servidor:
--   * Al pedir una nueva verificación se eliminan los tokens anteriores sin consumir del usuario.
--   * Un token solo es válido si consumed_at IS NULL y expires_at > now().
--   * Consumir un token y marcar el correo como verificado ocurre en una única transacción.

ALTER TABLE public.users ADD COLUMN email_verified_at timestamptz;

CREATE TABLE public.email_verification_tokens (
  token_hash  bytea       PRIMARY KEY,
  user_id     uuid        NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  CONSTRAINT email_verification_tokens_hash_length_check CHECK (octet_length(token_hash) = 32),
  CONSTRAINT email_verification_tokens_expires_after_creation CHECK (expires_at > created_at),
  CONSTRAINT email_verification_tokens_consumed_after_creation
    CHECK (consumed_at IS NULL OR consumed_at >= created_at)
);

-- Para la clave foránea (borrado en cascada y consultas por usuario).
CREATE INDEX email_verification_tokens_user_id_idx
  ON public.email_verification_tokens (user_id);

-- Como máximo UN token sin consumir por usuario: dos solicitudes simultáneas de verificación no
-- pueden dejar dos enlaces válidos a la vez.
CREATE UNIQUE INDEX email_verification_tokens_one_unconsumed_per_user_idx
  ON public.email_verification_tokens (user_id)
  WHERE consumed_at IS NULL;

-- Down Migration
-- Seguridad: no se elimina nada si hay datos de verificación (se perdería el estado de verificación
-- de las cuentas). Nunca usar CASCADE aquí. Primero se bloquean las tablas existentes (tokens antes que
-- users, el orden en que una inserción de token las toca por la clave foránea) para que ninguna fila
-- pueda entrar entre la comprobación y el borrado.
DO $$
BEGIN
  IF to_regclass('public.email_verification_tokens') IS NOT NULL THEN
    LOCK TABLE public.email_verification_tokens IN ACCESS EXCLUSIVE MODE;
  END IF;
  IF to_regclass('public.users') IS NOT NULL THEN
    LOCK TABLE public.users IN ACCESS EXCLUSIVE MODE;
  END IF;

  IF to_regclass('public.email_verification_tokens') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.email_verification_tokens) THEN
      RAISE EXCEPTION 'No se puede revertir: la tabla email_verification_tokens contiene filas.';
    END IF;
  END IF;

  IF to_regclass('public.users') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM pg_attribute
       WHERE attrelid = 'public.users'::regclass
         AND attname = 'email_verified_at'
         AND NOT attisdropped
     ) THEN
    IF EXISTS (SELECT 1 FROM public.users WHERE email_verified_at IS NOT NULL) THEN
      RAISE EXCEPTION 'No se puede revertir: hay usuarios con el correo verificado.';
    END IF;
  END IF;
END
$$;

DROP TABLE IF EXISTS public.email_verification_tokens;
ALTER TABLE IF EXISTS public.users DROP COLUMN IF EXISTS email_verified_at;
