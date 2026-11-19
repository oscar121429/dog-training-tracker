import type { Express } from 'express';
import type pg from 'pg';
import { createApp } from './app.js';
import type { BackgroundTasks } from './auth/backgroundTasks.js';
import { createPostgresAuthService } from './auth/postgresAuthService.js';
import { createPostgresVerificationService } from './auth/postgresVerificationService.js';
import type { VerificationService } from './auth/verificationService.js';
import type { Env } from './config/env.js';
import { buildHttpConfig } from './config/http.js';
import { checkDatabase } from './db/pool.js';
import {
  DEV_MAILBOX_DIR_NAME,
  createDevMailboxMailer,
  defaultDevMailboxDir,
} from './email/devMailbox.js';
import { createDisabledMailer, type Mailer } from './email/mailer.js';
import { createResendMailer } from './email/resendMailer.js';
import { createExerciseRepository } from './exercises/exerciseRepository.js';
import { createEmailLogId } from './logging/emailLogId.js';
import type { SecurityLogger } from './logging/securityLog.js';
import { createPostgresRateLimitStoreFactory } from './middleware/postgresRateLimitStore.js';
import { createPetPhotoRepository } from './pets/petPhotoRepository.js';
import { createPetRepository } from './pets/petRepository.js';
import { createTrainingLogRepository } from './trainingLogs/trainingLogRepository.js';
import { createPlanRepository } from './trainingPlan/planRepository.js';

// Composición compartida de la aplicación: de la configuración validada y un pool de PostgreSQL, construye
// los servicios y repositorios reales y llama a createApp. La usan el servidor de larga duración
// (server.ts: local y Render) y la función de Vercel (vercel.ts), que solo se diferencian en CÓMO arrancan
// (listen y temporizadores frente a una función por petición) y en las tareas en segundo plano.

// Correo de verificación. Sin RESEND_API_KEY y EMAIL_FROM (solo se permite fuera de producción) NO se envía
// nada: ni llamadas de red ni mensajes en el log. Los valores nunca se imprimen.
export const createMailer = (env: Env): Mailer => {
  if (env.DEV_MAILBOX) {
    // Solo desarrollo (la validación de entorno lo impide en producción y junto a Resend).
    console.warn(
      `Buzón de desarrollo activo: los correos no se envían, se guardan en ${DEV_MAILBOX_DIR_NAME}/ (abre latest.html).`,
    );
    return createDevMailboxMailer({ dir: defaultDevMailboxDir() });
  }
  if (env.RESEND_API_KEY !== undefined && env.EMAIL_FROM !== undefined) {
    return createResendMailer({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM });
  }
  console.warn(
    'Correo no configurado (RESEND_API_KEY / EMAIL_FROM): no se enviarán correos de verificación.',
  );
  return createDisabledMailer();
};

export interface ComposeOptions {
  env: Env;
  pool: pg.Pool;
  securityLogger: SecurityLogger;
  // Tareas en segundo plano del reenvío de verificación. Sin ellas, el servicio usa las suyas (propias de un
  // proceso de larga duración); en Vercel se pasan las basadas en waitUntil.
  background?: BackgroundTasks;
  // Carpeta del build del cliente: solo el servidor de larga duración sirve la web (en Vercel, el CDN).
  clientDistDir?: string | undefined;
  // Tras un inicio de sesión correcto (limpieza oportunista de sesiones en serverless).
  onLoginSucceeded?: () => void;
}

export interface ComposedApp {
  app: Express;
  verificationService: VerificationService;
}

export const composeApp = async ({
  env,
  pool,
  securityLogger,
  background,
  clientDistDir,
  onLoginSucceeded,
}: ComposeOptions): Promise<ComposedApp> => {
  // Calcula una vez el hash señuelo del login (Argon2id, ~80 ms): la composición espera a que termine.
  const authService = await createPostgresAuthService(pool);
  const httpConfig = buildHttpConfig(env);
  const verificationService = createPostgresVerificationService(pool, {
    mailer: createMailer(env),
    appOrigin: httpConfig.appOrigin,
    logoUrl: env.EMAIL_LOGO_URL,
    logger: securityLogger,
    ...(background ? { background } : {}),
  });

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
    // LOG_HASH_KEY solo se usa para derivar los identificadores de correo de los logs y las claves de los
    // límites de peticiones; nunca se imprime.
    emailLogId: createEmailLogId(env.LOG_HASH_KEY),
    securityLogger,
    // Contadores de los límites de peticiones en PostgreSQL (compartidos entre instancias). Si la base de
    // datos falla, las rutas limitadas fallan cerradas (500), nunca sin límite.
    rateLimitStoreFactory: createPostgresRateLimitStoreFactory({
      db: pool,
      hashKey: env.LOG_HASH_KEY,
      logger: securityLogger,
    }),
    ...(onLoginSucceeded ? { onLoginSucceeded } : {}),
  });

  return { app, verificationService };
};
