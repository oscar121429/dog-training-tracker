import { errorCodeOf, type SecurityLogger } from '../logging/securityLog.js';
import type { BackgroundTasks } from './backgroundTasks.js';
import { DEFAULT_SESSION_PURGE_INTERVAL_MS } from './sessionPurge.js';

// Limpieza oportunista de sesiones caducadas para entornos serverless, donde un temporizador
// (`setInterval`, como el de sessionPurge.ts) no es fiable: la instancia puede congelarse o destruirse
// en cualquier momento. En su lugar, un evento real (un inicio de sesión correcto) dispara la limpieza
// en segundo plano (con `waitUntil`, vía BackgroundTasks), sin retrasar la respuesta.
//
// Es solo higiene: las sesiones caducadas ya no se resuelven nunca (la validez la decide PostgreSQL en
// cada consulta), solo ocupan filas.
//
//  - Como mucho una ejecución por instancia cada `minIntervalMs` (por defecto 1 hora, como el
//    temporizador) y nunca dos a la vez. El límite es por instancia, no global: borrar es idempotente.
//  - Un fallo no se propaga ni afecta al inicio de sesión: se registra solo el código del error (nunca su
//    mensaje) y no se reintenta hasta el siguiente intervalo, para no insistir contra una base de datos
//    caída.
//  - `trigger` nunca lanza.

export interface OpportunisticPurgeOptions {
  // Borra las sesiones caducadas (sessionRepository.purgeExpired) y devuelve cuántas.
  purge: () => Promise<number>;
  background: BackgroundTasks;
  logger: SecurityLogger;
  minIntervalMs?: number;
  // Solo para pruebas.
  now?: () => number;
}

export interface OpportunisticPurge {
  // Lanza la limpieza en segundo plano si toca. No espera y nunca lanza.
  trigger(): void;
}

export const createOpportunisticPurge = ({
  purge,
  background,
  logger,
  minIntervalMs = DEFAULT_SESSION_PURGE_INTERVAL_MS,
  now = Date.now,
}: OpportunisticPurgeOptions): OpportunisticPurge => {
  let lastStartedAt: number | undefined;
  let running = false;
  // true solo mientras se planifica la tarea: si planificarla falla, se deshace el estado.
  let scheduling = false;

  // Registrar nunca debe afectar a la limpieza ni a quien la dispara.
  const safeLog: SecurityLogger['log'] = (event, fields) => {
    try {
      logger.log(event, fields);
    } catch {
      // Un fallo al registrar no debe afectar a nada más.
    }
  };

  return {
    trigger() {
      const previousStart = lastStartedAt;
      try {
        const current = now();
        if (running) return;
        if (lastStartedAt !== undefined && current - lastStartedAt < minIntervalMs) return;
        running = true;
        scheduling = true;
        lastStartedAt = current;
        background.run(async () => {
          try {
            const count = await purge();
            if (count > 0) safeLog('session_purged', { count });
          } catch (error) {
            safeLog('session_purge_failed', { errorCode: errorCodeOf(error) });
          } finally {
            running = false;
          }
        });
        scheduling = false;
      } catch {
        // Nada de lo que ocurra aquí puede afectar a la petición que lo dispara. Si ni siquiera se
        // pudo planificar, no cuenta como ejecución: se podrá reintentar en el siguiente login.
        if (scheduling) {
          running = false;
          lastStartedAt = previousStart;
          scheduling = false;
        }
      }
    },
  };
};
