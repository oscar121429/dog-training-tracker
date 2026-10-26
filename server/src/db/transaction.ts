import type pg from 'pg';

// Lo mínimo que necesitan los repositorios: sirve tanto un Pool como un PoolClient (dentro de una
// transacción).
export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<R>>;
}

// Ejecuta `fn` dentro de una transacción con una conexión propia del pool: COMMIT si termina bien y
// ROLLBACK si lanza (el error original se relanza tal cual). La conexión se devuelve siempre; si el
// propio ROLLBACK falla, la conexión se descarta en lugar de volver al pool en un estado dudoso.
export const withTransaction = async <T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await pool.connect();
  let discardConnection = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardConnection = true;
    }
    throw error;
  } finally {
    client.release(discardConnection);
  }
};
