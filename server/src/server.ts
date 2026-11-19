import path from 'node:path';
import { createApp } from './app.js';
import { createPostgresAuthService } from './auth/postgresAuthService.js';
import { createPostgresVerificationService } from './auth/postgresVerificationService.js';
import { startSessionPurge } from './auth/sessionPurge.js';
import { createSessionRepository } from './auth/sessionRepository.js';
import { createExerciseRepository } from './exercises/exerciseRepository.js';
import { createPetPhotoRepository } from './pets/petPhotoRepository.js';
import { createPetRepository } from './pets/petRepository.js';
import { createTrainingLogRepository } from './trainingLogs/trainingLogRepository.js';
import { createPlanRepository } from './trainingPlan/planRepository.js';
import { loadDotEnvFile, loadEnv } from './config/env.js';
import { buildHttpConfig } from './config/http.js';
import { checkDatabase, createPool } from './db/pool.js';
import {
  DEV_MAILBOX_DIR_NAME,
  createDevMailboxMailer,
  defaultDevMailboxDir,
} from './email/devMailbox.js';
import { createDisabledMailer, type Mailer } from './email/mailer.js';
import { createResendMailer } from './email/resendMailer.js';
import { createEmailLogId } from './logging/emailLogId.js';
import { createSecurityLogger } from './logging/securityLog.js';
import {
  createPostgresRateLimitStoreFactory,
  purgeExpiredRateLimits,
} from './middleware/postgresRateLimitStore.js';

const main = async (): Promise<void> => {
  loadDotEnvFile();
  const env = loadEnv();
  const pool = createPool(env.DATABASE_URL);
  // Calcula una vez el hash señuelo del login (Argon2id, ~80 ms): el arranque espera a que termine.
  const authService = await createPostgresAuthService(pool);
  const securityLogger = createSecurityLogger();
  const httpConfig = buildHttpConfig(env);

  // Correo de verificación. Sin RESEND_API_KEY y EMAIL_FROM (solo se permite fuera de producción) NO
  // se envía nada: ni llamadas de red ni mensajes en el log. Los valores nunca se imprimen.
  let mailer: Mailer = createDisabledMailer();
  if (env.DEV_MAILBOX) {
    // Solo desarrollo (la validación de entorno lo impide en producción y junto a Resend).
    mailer = createDevMailboxMailer({ dir: defaultDevMailboxDir() });
    console.warn(
      `Buzón de desarrollo activo: los correos no se envían, se guardan en ${DEV_MAILBOX_DIR_NAME}/ (abre latest.html).`,
    );
  } else if (env.RESEND_API_KEY !== undefined && env.EMAIL_FROM !== undefined) {
    mailer = createResendMailer({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM });
  } else {
    console.warn(
      'Correo no configurado (RESEND_API_KEY / EMAIL_FROM): no se enviarán correos de verificación.',
    );
  }
  const verificationService = createPostgresVerificationService(pool, {
    mailer,
    appOrigin: httpConfig.appOrigin,
    logoUrl: env.EMAIL_LOGO_URL,
    logger: securityLogger,
  });

  // Solo en producción la API sirve también la web compilada. Desde server/dist, client/dist está en
  // ../../client/dist. Si falta el build, createApp falla y el servidor no arranca.
  const clientDistDir =
    env.NODE_ENV === 'production'
      ? path.resolve(import.meta.dirname, '../../client/dist')
      : undefined;

  const app = createApp({
    clientDistDir,
    checkDatabase: () => checkDatabase(pool),
    authService,
    verificationService,
    petRepository: createPetRepository(pool),
    petPhotoRepository: createPetPhotoRepository(pool),
    exerciseRepository: createExerciseRepository(pool),
    trainingLogRepository: createTrainingLogRepository(pool),
    planRepository: createPlanRepository(pool),
    httpConfig,
    // LOG_HASH_KEY solo se usa para derivar los identificadores de correo de los logs; nunca se imprime.
    emailLogId: createEmailLogId(env.LOG_HASH_KEY),
    securityLogger,
    // Contadores de los límites de peticiones en PostgreSQL (compartidos entre instancias). Si la base
    // de datos falla, las rutas limitadas fallan cerradas (500), nunca sin límite.
    rateLimitStoreFactory: createPostgresRateLimitStoreFactory({
      db: pool,
      hashKey: env.LOG_HASH_KEY,
      logger: securityLogger,
    }),
  });

  // Limpieza periódica de sesiones caducadas (temporizador unref; se detiene al cerrar el servidor).
  const sessionPurge = startSessionPurge({
    // Sesiones y contadores de límites caducados. Se intentan las dos limpiezas aunque una falle; el
    // recuento que se registra es el de sesiones.
    purge: async () => {
      const [sessions, limits] = await Promise.allSettled([
        createSessionRepository(pool).purgeExpired(),
        purgeExpiredRateLimits(pool),
      ]);
      if (sessions.status === 'rejected') throw sessions.reason;
      if (limits.status === 'rejected') throw limits.reason;
      return sessions.value;
    },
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
