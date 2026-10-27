import { errorCodeOf, type SecurityLogger } from '../logging/securityLog.js';

export const DEFAULT_SESSION_PURGE_INTERVAL_MS = 60 * 60 * 1000; // 1 hora

export interface SessionPurgeJob {
  // Detiene el temporizador y espera a que termine la ejecución en curso (si la hay), para poder
  // cerrar el pool de conexiones después sin cortar una consulta.
  stop(): Promise<void>;
}

export interface SessionPurgeOptions {
  // Borra las sesiones caducadas (sessionRepository.purgeExpired) y devuelve cuántas.
  purge: () => Promise<number>;
  logger: SecurityLogger;
  intervalMs?: number;
}

// Limpieza periódica de sesiones caducadas (por la caducidad absoluta o por inactividad).
//  - Se ejecuta una vez al arrancar (el servidor pudo estar parado días) y después cada intervalo.
//  - El temporizador es `unref`: por sí solo no mantiene vivo el proceso.
//  - Nunca hay dos ejecuciones a la vez.
//  - Un fallo no tumba el proceso ni se propaga: se registra únicamente el código del error (nunca su
//    mensaje, que podría contener datos) y se reintenta en el siguiente intervalo.
export const startSessionPurge = ({
  purge,
  logger,
  intervalMs = DEFAULT_SESSION_PURGE_INTERVAL_MS,
}: SessionPurgeOptions): SessionPurgeJob => {
  let current: Promise<void> | undefined;
  let stopped = false;

  // Nada de lo que ocurra aquí puede propagarse: una promesa rechazada sin capturar terminaría el
  // proceso. Por eso el propio registro se protege (el logger de producción ya no lanza, pero este
  // trabajo no debe depender de ello).
  const safeLog: SecurityLogger['log'] = (event, fields) => {
    try {
      logger.log(event, fields);
    } catch {
      // Un fallo al registrar no debe afectar a la limpieza.
    }
  };

  const run = async (): Promise<void> => {
    try {
      const count = await purge();
      if (count > 0) safeLog('session_purged', { count });
    } catch (error) {
      safeLog('session_purge_failed', { errorCode: errorCodeOf(error) });
    }
  };

  const tick = (): void => {
    if (stopped || current) return;
    current = (async () => {
      try {
        await run();
      } finally {
        current = undefined;
      }
    })();
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref();
  tick();

  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await current;
    },
  };
};
