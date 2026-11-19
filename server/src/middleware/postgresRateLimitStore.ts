import { createHmac } from 'node:crypto';
import type { ClientRateLimitInfo, IncrementResponse, Store } from 'express-rate-limit';
import { LOG_HASH_KEY_MIN_LENGTH } from '../config/env.js';
import type { Queryable } from '../db/transaction.js';
import { errorCodeOf, type SecurityLogger } from '../logging/securityLog.js';

// Almacén de contadores de express-rate-limit (v8, interfaz `Store`) en PostgreSQL, compartido entre
// todas las instancias de la aplicación. Tabla: rate_limits (migración create-rate-limits).
//
// ATOMICIDAD. Cada operación es UNA sentencia SQL (sin transacción explícita): `increment` es un
// INSERT ... ON CONFLICT (key_hash) DO UPDATE, así que PostgreSQL serializa los incrementos concurrentes
// de una misma clave con el bloqueo de la fila (ninguno se pierde, desde la misma instancia o desde otra),
// y la decisión «¿ha caducado la ventana?» se toma con el reloj de PostgreSQL (now()), no con el de cada
// instancia. Una sola sentencia es además compatible con el modo transacción del pooler de Neon.
//
// PRIVACIDAD. La clave (IP, o correo + IP) nunca se guarda: se almacena su HMAC-SHA-256. La clave del HMAC
// es LOG_HASH_KEY, pero no se usa directamente: se deriva una subclave propia para este uso (separación
// de dominios respecto a los identificadores de correo de los logs). El mismo identificador da siempre la
// misma clave (entre instancias y reinicios, mientras no cambie LOG_HASH_KEY) y cada limitador tiene su
// prefijo, así que sus contadores son independientes. Rotar LOG_HASH_KEY reinicia los contadores.
//
// FALLO CERRADO. Si PostgreSQL falla, `increment` lanza RateLimitStoreError: express-rate-limit (con su
// `passOnStoreError: false` por defecto) pasa el error al manejador de errores y la petición recibe un 500
// genérico; nunca se deja pasar sin contar. El detalle del error no sale al cliente ni al log del
// manejador: el error propio lleva un mensaje fijo y solo se registra el código (evento
// rate_limit_store_failed). Un 429 por límite alcanzado es una respuesta normal y distinta de este fallo.
//
// EXCEPCIÓN DELIBERADA: `decrement` NUNCA rechaza. express-rate-limit lo invoca desde una promesa que
// nadie espera (tras terminar la respuesta, para skipSuccessfulRequests); un rechazo allí sería una
// «unhandled rejection» y terminaría el proceso. Si falla, el contador conserva esa petición (el lado
// estricto: nunca se concede más cupo del debido) y se registra el código.

export const RATE_LIMIT_KEY_DERIVATION_LABEL = 'dogapp:rate-limit-key:v1';

// Error propio, con mensaje fijo: el de pg puede incluir usuario, host o fragmentos de la consulta.
export class RateLimitStoreError extends Error {
  constructor() {
    super('El almacén de límites de peticiones no está disponible');
    this.name = 'RateLimitStoreError';
  }
}

export interface PostgresRateLimitStoreOptions {
  db: Queryable;
  // Secreto del HMAC (LOG_HASH_KEY).
  hashKey: string;
  // Nombre del limitador: prefijo de sus claves y valor del campo `limiter` de los logs (a-z y _).
  name: string;
  // Duración de la ventana en milisegundos (la misma que se pasa a rateLimit()).
  windowMs: number;
  logger?: SecurityLogger;
}

interface CounterRow {
  hits: number;
  reset_at: Date;
}

const INCREMENT_SQL = `
  INSERT INTO rate_limits (key_hash, hits, reset_at)
  VALUES ($1, 1, now() + make_interval(secs => $2))
  ON CONFLICT (key_hash) DO UPDATE
  SET hits = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.hits + 1 END,
      reset_at = CASE WHEN rate_limits.reset_at <= now()
                      THEN now() + make_interval(secs => $2)
                      ELSE rate_limits.reset_at END
  RETURNING hits, reset_at`;

export class PostgresRateLimitStore implements Store {
  // Las claves viven en la base de datos: otra instancia las ve (lo exige la detección de doble
  // conteo de express-rate-limit, que además pide un prefijo único por limitador).
  readonly localKeys = false;
  readonly prefix: string;

  private readonly db: Queryable;
  private readonly name: string;
  private readonly windowSeconds: number;
  private readonly logger: SecurityLogger | undefined;
  private readonly subKey: Buffer;

  constructor({ db, hashKey, name, windowMs, logger }: PostgresRateLimitStoreOptions) {
    if (hashKey.length < LOG_HASH_KEY_MIN_LENGTH) {
      throw new Error(`LOG_HASH_KEY debe tener al menos ${LOG_HASH_KEY_MIN_LENGTH} caracteres`);
    }
    if (!/^[a-z_]{1,40}$/.test(name)) {
      throw new Error('El nombre del limitador debe tener entre 1 y 40 caracteres (a-z y _)');
    }
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new Error('windowMs debe ser un número positivo');
    }
    this.db = db;
    this.name = name;
    this.prefix = `${name}:`;
    this.windowSeconds = windowMs / 1000;
    this.logger = logger;
    this.subKey = createHmac('sha256', hashKey).update(RATE_LIMIT_KEY_DERIVATION_LABEL).digest();
  }

  // HMAC-SHA-256 (32 bytes) de prefijo + clave. El separador evita que dos pares distintos
  // (prefijo, clave) den la misma entrada.
  keyHash(key: string): Buffer {
    return createHmac('sha256', this.subKey).update(`${this.prefix}\0${key}`).digest();
  }

  private report(error: unknown): void {
    try {
      this.logger?.log('rate_limit_store_failed', {
        limiter: this.name,
        errorCode: errorCodeOf(error),
      });
    } catch {
      // Un fallo al registrar no debe cambiar el resultado.
    }
  }

  async increment(key: string): Promise<IncrementResponse> {
    try {
      const result = await this.db.query<CounterRow>(INCREMENT_SQL, [
        this.keyHash(key),
        this.windowSeconds,
      ]);
      const row = result.rows[0];
      if (!row) throw new Error('INSERT sin fila devuelta');
      return { totalHits: row.hits, resetTime: row.reset_at };
    } catch (error) {
      this.report(error);
      throw new RateLimitStoreError();
    }
  }

  // Nunca rechaza (ver arriba). No baja de 0 ni toca ventanas ya caducadas.
  async decrement(key: string): Promise<void> {
    try {
      await this.db.query(
        `UPDATE rate_limits SET hits = GREATEST(hits - 1, 0)
         WHERE key_hash = $1 AND reset_at > now()`,
        [this.keyHash(key)],
      );
    } catch (error) {
      this.report(error);
    }
  }

  async resetKey(key: string): Promise<void> {
    try {
      await this.db.query('DELETE FROM rate_limits WHERE key_hash = $1', [this.keyHash(key)]);
    } catch (error) {
      this.report(error);
      throw new RateLimitStoreError();
    }
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    try {
      const result = await this.db.query<CounterRow>(
        'SELECT hits, reset_at FROM rate_limits WHERE key_hash = $1 AND reset_at > now()',
        [this.keyHash(key)],
      );
      const row = result.rows[0];
      return row ? { totalHits: row.hits, resetTime: row.reset_at } : undefined;
    } catch (error) {
      this.report(error);
      throw new RateLimitStoreError();
    }
  }
}

// Crea un almacén por limitador (express-rate-limit exige instancias distintas, con prefijo único).
export type RateLimitStoreFactory = (name: string, rule: { windowMs: number }) => Store;

export const createPostgresRateLimitStoreFactory = (options: {
  db: Queryable;
  hashKey: string;
  logger?: SecurityLogger;
}): RateLimitStoreFactory => {
  return (name, rule) => new PostgresRateLimitStore({ ...options, name, windowMs: rule.windowMs });
};

// Borra los contadores de ventanas ya caducadas y devuelve cuántos. Es solo limpieza: un contador
// caducado ya se ignora y se reinicia en el siguiente incremento.
export const purgeExpiredRateLimits = async (db: Queryable): Promise<number> => {
  const result = await db.query('DELETE FROM rate_limits WHERE reset_at <= now()');
  return result.rowCount ?? 0;
};
