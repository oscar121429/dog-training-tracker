import express, { type Express } from 'express';
import type { AuthService } from './auth/authService.js';
import type { VerificationService } from './auth/verificationService.js';
import type { HttpConfig } from './config/http.js';
import type { EmailLogId } from './logging/emailLogId.js';
import { createSecurityLogger, type SecurityLogger } from './logging/securityLog.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createClientApp } from './middleware/clientApp.js';
import { noStore } from './middleware/noStore.js';
import { createOriginCheck } from './middleware/originCheck.js';
import { createRequireRegistrationOpen } from './middleware/requireRegistrationOpen.js';
import {
  DEFAULT_RATE_LIMITS,
  createRateLimiters,
  type RateLimitSettings,
} from './middleware/rateLimit.js';
import type { RateLimitStoreFactory } from './middleware/postgresRateLimitStore.js';
import { createSecurityHeaders } from './middleware/securityHeaders.js';
import { createAuthRouter } from './routes/auth.js';
import { createHealthRouter } from './routes/health.js';
import { createExercisesRouter } from './routes/exercises.js';
import { createDayRouter } from './routes/day.js';
import { createPetPhotoRouter } from './routes/petPhoto.js';
import { createPetsRouter } from './routes/pets.js';
import { createPlanRouter } from './routes/plan.js';
import { createStatsRouter } from './routes/stats.js';
import type { ExerciseRepository } from './exercises/exerciseRepository.js';
import type { PetPhotoRepository } from './pets/petPhotoRepository.js';
import type { PetRepository } from './pets/petRepository.js';
import { createTrainingLogsRouter } from './routes/trainingLogs.js';
import type { TrainingLogRepository } from './trainingLogs/trainingLogRepository.js';
import type { PlanRepository } from './trainingPlan/planRepository.js';

export interface AppDependencies {
  checkDatabase: () => Promise<boolean>;
  // Servicio de autenticación, configuración HTTP e identificador de correos para los logs:
  // obligatorios, para que un servidor mal compuesto no pueda arrancar sin las rutas de autenticación
  // ni sin sus protecciones.
  authService: AuthService;
  verificationService: VerificationService;
  petRepository: PetRepository;
  petPhotoRepository: PetPhotoRepository;
  exerciseRepository: ExerciseRepository;
  trainingLogRepository: TrainingLogRepository;
  planRepository: PlanRepository;
  httpConfig: HttpConfig;
  emailLogId: EmailLogId;
  // Por defecto escribe en la consola (lista blanca de campos; ver logging/securityLog.ts).
  securityLogger?: SecurityLogger;
  // Por defecto, los límites aprobados (DEFAULT_RATE_LIMITS). Los tests los sustituyen.
  rateLimits?: RateLimitSettings;
  // Almacén de los contadores de los límites (por defecto, en memoria). En producción, PostgreSQL:
  // middleware/postgresRateLimitStore.ts.
  rateLimitStoreFactory?: RateLimitStoreFactory;
  // Carpeta del build del cliente (client/dist). Si se indica, la API también sirve la web en el
  // mismo origen; si no, solo responde la API (desarrollo, donde la web la sirve Vite, y pruebas).
  clientDistDir?: string;
  // Tras un inicio de sesión correcto (p. ej. limpieza oportunista de sesiones en serverless, ver
  // auth/opportunisticPurge.ts). No se espera ni afecta a la respuesta.
  onLoginSucceeded?: () => void;
}

// No abre ningún puerto: permite probar la API con Supertest.
export const createApp = (deps: AppDependencies): Express => {
  const app = express();
  const logger = deps.securityLogger ?? createSecurityLogger();
  const limiters = createRateLimiters(deps.rateLimits ?? DEFAULT_RATE_LIMITS, {
    logger,
    emailLogId: deps.emailLogId,
    ...(deps.rateLimitStoreFactory ? { storeFactory: deps.rateLimitStoreFactory } : {}),
  });

  app.disable('x-powered-by');
  // false (por defecto) o un número de saltos validado en env.ts. req.ip, que usan los límites y el
  // log de seguridad, solo hace caso de X-Forwarded-For con un número de saltos configurado.
  app.set('trust proxy', deps.httpConfig.trustProxy);
  app.use(createSecurityHeaders(deps.httpConfig));

  // Las respuestas de autenticación (también los errores) no se guardan en cachés.
  app.use('/api/auth', noStore);
  // Los datos de las mascotas son privados: tampoco se guardan en cachés.
  app.use('/api/pets', noStore);
  app.use('/api/exercises', noStore);
  app.use('/api/training-logs', noStore);
  // Origin exacto en las peticiones que cambian estado, ANTES de procesar ningún cuerpo.
  app.use('/api', createOriginCheck(deps.httpConfig, logger));
  // Registro cerrado por defecto: se rechaza ANTES del límite (no consume cupo) y del cuerpo.
  app.post('/api/auth/register', createRequireRegistrationOpen(deps.httpConfig, logger));
  // Límites por IP de registro y login, también antes de analizar el cuerpo (no lo necesitan).
  app.post('/api/auth/register', limiters.registerIp);
  app.post('/api/auth/login', limiters.loginIp);
  app.post('/api/auth/verification/resend', limiters.resendIp);
  app.post('/api/auth/verify-email', limiters.verifyIp);
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', createHealthRouter(deps.checkDatabase));
  app.use(
    '/api/auth',
    createAuthRouter({
      authService: deps.authService,
      verificationService: deps.verificationService,
      httpConfig: deps.httpConfig,
      logger,
      emailLogId: deps.emailLogId,
      loginEmailIpLimiter: limiters.loginEmailIp,
      resendEmailIpLimiter: limiters.resendEmailIp,
      ...(deps.onLoginSucceeded ? { onLoginSucceeded: deps.onLoginSucceeded } : {}),
    }),
  );

  // Antes que el router de mascotas: /api/pets/:petId/plan tiene su propio router.
  app.use(
    '/api/pets/:petId/plan',
    createPlanRouter({
      planRepository: deps.planRepository,
      authService: deps.authService,
      httpConfig: deps.httpConfig,
      logger,
    }),
  );

  // Fotografía de la mascota: cuerpo binario (hasta 512 KB) con su propio parser; GET con caché privada.
  app.use(
    '/api/pets/:petId/photo',
    createPetPhotoRouter({
      petPhotoRepository: deps.petPhotoRepository,
      authService: deps.authService,
      httpConfig: deps.httpConfig,
      logger,
    }),
  );

  app.use(
    '/api/pets/:petId/day',
    createDayRouter({
      planRepository: deps.planRepository,
      authService: deps.authService,
      httpConfig: deps.httpConfig,
      logger,
    }),
  );

  app.use(
    '/api/pets/:petId/stats',
    createStatsRouter({
      trainingLogRepository: deps.trainingLogRepository,
      authService: deps.authService,
      httpConfig: deps.httpConfig,
      logger,
    }),
  );

  app.use(
    '/api/pets',
    createPetsRouter({
      petRepository: deps.petRepository,
      authService: deps.authService,
      httpConfig: deps.httpConfig,
      logger,
    }),
  );

  app.use(
    '/api/exercises',
    createExercisesRouter({
      exerciseRepository: deps.exerciseRepository,
      authService: deps.authService,
      httpConfig: deps.httpConfig,
      logger,
    }),
  );

  app.use(
    '/api/training-logs',
    createTrainingLogsRouter({
      trainingLogRepository: deps.trainingLogRepository,
      authService: deps.authService,
      httpConfig: deps.httpConfig,
      logger,
    }),
  );

  // La web, después de TODAS las rutas de la API para no poder taparlas, y antes del 404 JSON.
  if (deps.clientDistDir !== undefined) {
    app.use(createClientApp({ distDir: deps.clientDistDir }));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};
