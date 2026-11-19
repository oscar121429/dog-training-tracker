import path from 'node:path';
import { startSessionPurge } from './auth/sessionPurge.js';
import { composeApp } from './compose.js';
import { loadDotEnvFile, loadEnv } from './config/env.js';
import { createPool } from './db/pool.js';
import { createSecurityLogger } from './logging/securityLog.js';
import { createPurgeExpiredState } from './maintenance/purgeExpiredState.js';

// Servidor de larga duración (desarrollo local y Render): abre el puerto, programa la limpieza periódica y
// se cierra de forma ordenada. La composición de la aplicación es común con la función de Vercel
// (compose.ts); el arranque en Vercel está en vercel.ts.
const main = async (): Promise<void> => {
  loadDotEnvFile();
  const env = loadEnv();
  const pool = createPool(env.DATABASE_URL, {
    ...(env.DATABASE_POOL_MAX !== undefined ? { max: env.DATABASE_POOL_MAX } : {}),
  });
  const securityLogger = createSecurityLogger();

  // Solo en producción la API sirve también la web compilada. Desde server/dist, client/dist está en
  // ../../client/dist. Si falta el build, createApp falla y el servidor no arranca.
  const clientDistDir =
    env.NODE_ENV === 'production'
      ? path.resolve(import.meta.dirname, '../../client/dist')
      : undefined;

  const { app, verificationService } = await composeApp({
    env,
    pool,
    securityLogger,
    clientDistDir,
  });

  // Limpieza periódica de sesiones y contadores de límites caducados (temporizador unref; se detiene al
  // cerrar el servidor).
  const sessionPurge = startSessionPurge({
    purge: createPurgeExpiredState(pool),
    logger: securityLogger,
  });

  const server = app.listen(env.PORT, () => {
    console.log(`API escuchando en http://localhost:${env.PORT}`);
  });

  const shutdown = (signal: string): void => {
    console.log(`${signal} recibido, cerrando...`);
    server.close(async () => {
      await sessionPurge.stop();
      // Reenvíos de verificación en curso (segundo plano): antes de cerrar el pool.
      await verificationService.drain();
      await pool.end();
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
