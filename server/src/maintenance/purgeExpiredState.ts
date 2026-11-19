import type pg from 'pg';
import { createSessionRepository } from '../auth/sessionRepository.js';
import { purgeExpiredRateLimits } from '../middleware/postgresRateLimitStore.js';

// Limpieza de estado caducado de la base de datos: sesiones (por caducidad absoluta o inactividad) y
// contadores de límites de peticiones de ventanas ya terminadas. Es solo higiene: ni unas ni otros se
// tienen en cuenta ya (la validez la decide PostgreSQL en cada consulta).
//
// La usan el temporizador del servidor de larga duración (server.ts) y la limpieza oportunista en
// serverless (vercel.ts).
//
// Se intentan las dos limpiezas aunque una falle. El recuento devuelto es el de SESIONES (es lo que
// registra el evento session_purged). Si alguna falló, se lanza su error DESPUÉS de intentar ambas.
export const createPurgeExpiredState =
  (pool: pg.Pool): (() => Promise<number>) =>
  async () => {
    const [sessions, limits] = await Promise.allSettled([
      createSessionRepository(pool).purgeExpired(),
      purgeExpiredRateLimits(pool),
    ]);
    if (sessions.status === 'rejected') throw sessions.reason;
    if (limits.status === 'rejected') throw limits.reason;
    return sessions.value;
  };
