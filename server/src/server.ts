import { createApp } from './app.js';
import { createPostgresAuthService } from './auth/postgresAuthService.js';
import { startSessionPurge } from './auth/sessionPurge.js';
import { createSessionRepository } from './auth/sessionRepository.js';
import { loadDotEnvFile, loadEnv } from './config/env.js';
import { buildHttpConfig } from './config/http.js';
import { checkDatabase, createPool } from './db/pool.js';
import { createEmailLogId } from './logging/emailLogId.js';
import { createSecurityLogger } from './logging/securityLog.js';

const main = async (): Promise<void> => {
  loadDotEnvFile();
  const env = loadEnv();
  const pool = createPool(env.DATABASE_URL);
  // Calcula una vez el hash señuelo del login (Argon2id, ~80 ms): el arranque espera a que termine.
  const authService = await createPostgresAuthService(pool);
  const securityLogger = createSecurityLogger();
  const app = createApp({
    checkDatabase: () => checkDatabase(pool),
    authService,
    httpConfig: buildHttpConfig(env),
    // LOG_HASH_KEY solo se usa para derivar los identificadores de correo de los logs; nunca se imprime.
    emailLogId: createEmailLogId(env.LOG_HASH_KEY),
    securityLogger,
  });

  // Limpieza periódica de sesiones caducadas (temporizador unref; se detiene al cerrar el servidor).
  const sessionPurge = startSessionPurge({
    purge: () => createSessionRepository(pool).purgeExpired(),
    logger: securityLogger,
  });

  const server = app.listen(env.PORT, () => {
    console.log(`API escuchando en http://localhost:${env.PORT}`);
  });

  const shutdown = (signal: string): void => {
    console.log(`${signal} recibido, cerrando...`);
    server.close(async () => {
      await sessionPurge.stop();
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
