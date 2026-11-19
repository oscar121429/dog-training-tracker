import pg from 'pg';

export const createPool = (connectionString: string): pg.Pool => {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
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
