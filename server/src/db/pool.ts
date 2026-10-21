import pg from 'pg';

export const createPool = (connectionString: string): pg.Pool => {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 3000,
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
