-- Up Migration
-- Contadores de los límites de peticiones (express-rate-limit) en PostgreSQL, compartidos entre todas las
-- instancias de la aplicación (en serverless cada instancia tendría, si no, su propio contador en memoria).
-- Migración ADITIVA: no toca ninguna tabla ni dato existente.
--
-- * key_hash: HMAC-SHA-256 (32 bytes) del identificador del límite (IP, o correo + IP) con un prefijo por
--   limitador. Nunca se guarda la IP ni el correo en claro, ni siquiera en un campo auxiliar. Una clave
--   por fila: la clave primaria hace posible el INSERT ... ON CONFLICT atómico del contador.
-- * hits: número de peticiones en la ventana actual. Nunca negativo (CHECK): al decrementar, la
--   aplicación no baja de 0.
-- * reset_at: fin de la ventana. Lo fija PostgreSQL con su propio reloj (now()), no la hora de cada
--   instancia, para que no haya discrepancias entre ellas. Una fila con reset_at pasado está caducada:
--   el siguiente incremento la reinicia, y la limpieza periódica la borra.
-- * Sin columnas de fecha de creación ni de actualización: no hacen falta y cada fila es efímera.
-- * El índice por reset_at sirve a la limpieza de filas caducadas (DELETE ... WHERE reset_at <= now()).
--   La tabla no crece sin límite: cada clave ocupa una fila solo mientras dura su ventana y la
--   limpieza periódica borra las caducadas.

CREATE TABLE public.rate_limits (
  key_hash  bytea        PRIMARY KEY,
  hits      integer      NOT NULL,
  reset_at  timestamptz  NOT NULL,
  CONSTRAINT rate_limits_key_hash_check CHECK (octet_length(key_hash) = 32),
  CONSTRAINT rate_limits_hits_check CHECK (hits >= 0)
);

-- Limpieza de filas caducadas.
CREATE INDEX rate_limits_reset_at_idx ON public.rate_limits (reset_at);

-- Down Migration
-- Los contadores son datos efímeros que se regeneran solos: borrar la tabla no pierde datos de las
-- personas usuarias. Nunca usar CASCADE aquí.
DROP TABLE IF EXISTS public.rate_limits;
