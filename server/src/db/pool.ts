import pg from 'pg';

// Conexiones máximas por defecto (servidor de larga duración: local y Render). En serverless (Vercel) cada
// instancia tiene su propio pool, así que allí se usa un valor menor (ver vercel.ts).
export const DEFAULT_POOL_MAX = 10;

export interface PoolOptions {
  // Conexiones máximas del pool (entero positivo). Ver DATABASE_POOL_MAX en config/env.ts.
  max?: number;
}

export const createPool = (
  connectionString: string,
  { max = DEFAULT_POOL_MAX }: PoolOptions = {},
): pg.Pool => {
  if (!Number.isInteger(max) || max < 1) {
    throw new Error('El máximo de conexiones del pool debe ser un entero positivo');
  }
  const pool = new pg.Pool({
    connectionString,
    max,
    // Detecta antes las conexiones cortadas (p. ej. una base de datos que se suspende o un pooler que
    // cierra), en lugar de descubrirlo en la siguiente consulta.
    keepAlive: true,
    // 10 s: con una base de datos que escala a cero (Neon Free se suspende a los 5 min sin consultas), la
    // primera conexión tras la inactividad incluye reanudar el cómputo, además de la red y el TLS.
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
  });

  // Evita que un error en un cliente inactivo tumbe el proceso.
  pool.on('error', (error) => {
    console.error('Error inesperado en el pool de PostgreSQL:', error.message);
  });

  return pool;
};

export const checkDatabase = async (pool: pg.Pool): Promise<boolean> => {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (error) {
    console.error('Fallo al comprobar PostgreSQL:', error instanceof Error ? error.message : error);
    return false;
  }
};
