-- Up Migration
-- Fase 1: usuarios y sesiones propias en PostgreSQL (ver docs/roadmap.md).
--
-- Dependencias:
--   * Extensión citext: la habilita la migración 1700000000000_enable-citext, que debe ir antes.
--   * gen_random_uuid(): función nativa de PostgreSQL 13 o superior.
--
-- Reglas que NO impone la base de datos y debe aplicar el código del servidor:
--   * Caducidad absoluta de 30 días: al crear la sesión, expires_at = now() + 30 días. Nunca se
--     amplía después. La sesión solo es válida mientras expires_at > now().
--   * Caducidad por inactividad de 7 días: la sesión solo es válida mientras
--     last_activity_at > now() - 7 días. last_activity_at se actualiza con la actividad.
--   * Usar siempre el reloj de la base de datos (now()), no el de la aplicación.

CREATE TABLE public.users (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext      NOT NULL,
  password_hash text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  -- Sin trigger: la aplicación actualiza updated_at cuando modifica la fila.
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_key UNIQUE (email),
  CONSTRAINT users_email_length_check CHECK (char_length(email::text) BETWEEN 3 AND 254),
  CONSTRAINT users_password_hash_not_empty CHECK (password_hash <> '')
);

-- id_hash es el SHA-256 (32 bytes) del identificador de sesión; el identificador en claro nunca se
-- guarda. expires_at es la caducidad absoluta; la de inactividad se calcula con last_activity_at.
CREATE TABLE public.sessions (
  id_hash          bytea       PRIMARY KEY,
  user_id          uuid        NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  csrf_token       text        NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  CONSTRAINT sessions_id_hash_length_check CHECK (octet_length(id_hash) = 32),
  CONSTRAINT sessions_csrf_token_not_empty CHECK (csrf_token <> ''),
  CONSTRAINT sessions_expires_after_creation CHECK (expires_at > created_at)
);

CREATE INDEX sessions_user_id_idx ON public.sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON public.sessions (expires_at);

-- Down Migration
-- Seguridad: no se eliminan las tablas si contienen filas. Nunca usar CASCADE aquí.
-- Primero se bloquean las tablas existentes (sessions antes que users, el mismo orden en que una
-- inserción las toca por la clave foránea) para que ninguna fila pueda entrar entre la comprobación
-- y el DROP. Los bloqueos se mantienen hasta el final de la transacción de la migración.
DO $$
BEGIN
  IF to_regclass('public.sessions') IS NOT NULL THEN
    LOCK TABLE public.sessions IN ACCESS EXCLUSIVE MODE;
  END IF;
  IF to_regclass('public.users') IS NOT NULL THEN
    LOCK TABLE public.users IN ACCESS EXCLUSIVE MODE;
  END IF;

  IF to_regclass('public.sessions') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.sessions) THEN
      RAISE EXCEPTION 'No se puede revertir: la tabla sessions contiene filas.';
    END IF;
  END IF;
  IF to_regclass('public.users') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.users) THEN
      RAISE EXCEPTION 'No se puede revertir: la tabla users contiene filas.';
    END IF;
  END IF;
END
$$;

DROP TABLE IF EXISTS public.sessions;
DROP TABLE IF EXISTS public.users;
