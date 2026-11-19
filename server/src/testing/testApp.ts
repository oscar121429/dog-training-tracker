import type { AppDependencies } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import type { VerificationService } from '../auth/verificationService.js';
import type { ExerciseRepository } from '../exercises/exerciseRepository.js';
import type { PetPhotoRepository } from '../pets/petPhotoRepository.js';
import type { PetRepository } from '../pets/petRepository.js';
import type { TrainingLogRepository } from '../trainingLogs/trainingLogRepository.js';
import type { PlanRepository } from '../trainingPlan/planRepository.js';
import { buildHttpConfig } from '../config/http.js';
import { createEmailLogId } from '../logging/emailLogId.js';

// Origen y configuración HTTP de desarrollo para las pruebas.
export const TEST_APP_ORIGIN = 'http://localhost:5173';
export const testHttpConfig = buildHttpConfig({
  APP_ORIGIN: TEST_APP_ORIGIN,
  REGISTRATION_OPEN: true,
});

// Clave de pruebas para el HMAC de los correos (no es un secreto real).
export const TEST_LOG_HASH_KEY = 't'.repeat(32);
export const testEmailLogId = createEmailLogId(TEST_LOG_HASH_KEY);

// Límites tan altos que no interfieren con pruebas que no tratan del rate limiting. Las pruebas del
// rate limiting pasan sus propios límites.
const WINDOW_MS = 60 * 60 * 1000;
export const unlimitedRateLimits = {
  registerPerIp: { windowMs: WINDOW_MS, limit: 100_000 },
  loginPerIp: { windowMs: WINDOW_MS, limit: 100_000 },
  loginFailuresPerEmailIp: { windowMs: WINDOW_MS, limit: 100_000 },
  resendPerIp: { windowMs: WINDOW_MS, limit: 100_000 },
  resendPerEmailIp: { windowMs: WINDOW_MS, limit: 100_000 },
  verifyPerIp: { windowMs: WINDOW_MS, limit: 100_000 },
};

// Servicio de autenticación para pruebas que no lo usan: cualquier uso inesperado falla de forma
// visible en lugar de devolver datos inventados.
export const createUnusedAuthService = (): AuthService => {
  const unused = async (): Promise<never> => {
    throw new Error('authService no debería usarse en esta prueba');
  };
  return { register: unused, login: unused, logout: unused, resolveSession: unused };
};

// Servicio de verificación para pruebas que no lo usan: cualquier uso inesperado falla.
export const createUnusedVerificationService = (): VerificationService => {
  const unused = async (): Promise<never> => {
    throw new Error('verificationService no debería usarse en esta prueba');
  };
  return {
    deliver: unused,
    requestResend: () => {
      throw new Error('verificationService no debería usarse en esta prueba');
    },
    verify: unused,
    drain: async () => {},
  };
};

// Repositorio de mascotas para pruebas que no lo usan: cualquier uso inesperado falla.
export const createUnusedPetRepository = (): PetRepository => {
  const unused = async (): Promise<never> => {
    throw new Error('petRepository no debería usarse en esta prueba');
  };
  return { list: unused, get: unused, create: unused, update: unused, delete: unused };
};

// Repositorio de fotografías para pruebas que no lo usan: cualquier uso inesperado falla.
export const createUnusedPetPhotoRepository = (): PetPhotoRepository => {
  const unused = async (): Promise<never> => {
    throw new Error('petPhotoRepository no debería usarse en esta prueba');
  };
  return { get: unused, put: unused, delete: unused };
};

// Repositorio de ejercicios para pruebas que no lo usan: cualquier uso inesperado falla.
export const createUnusedExerciseRepository = (): ExerciseRepository => {
  const unused = async (): Promise<never> => {
    throw new Error('exerciseRepository no debería usarse en esta prueba');
  };
  return { list: unused, get: unused, create: unused, update: unused, delete: unused };
};

// Repositorio de sesiones de entrenamiento para pruebas que no lo usan: cualquier uso inesperado falla.
export const createUnusedTrainingLogRepository = (): TrainingLogRepository => {
  const unused = async (): Promise<never> => {
    throw new Error('trainingLogRepository no debería usarse en esta prueba');
  };
  return {
    list: unused,
    get: unused,
    create: unused,
    update: unused,
    findLevelExerciseId: unused,
    delete: unused,
    getStats: unused,
  };
};

// Repositorio del plan de entrenamiento para pruebas que no lo usan: cualquier uso inesperado falla.
export const createUnusedPlanRepository = (): PlanRepository => {
  const unused = async (): Promise<never> => {
    throw new Error('planRepository no debería usarse en esta prueba');
  };
  return {
    getPlan: unused,
    getDay: unused,
    replacePlan: unused,
    scoreExercise: unused,
    deleteScore: unused,
  };
};

// Dependencias completas de createApp para pruebas: solo hay que indicar lo que cambia.
export const testAppDeps = (
  overrides: Partial<AppDependencies> & Pick<AppDependencies, 'checkDatabase'>,
): AppDependencies => ({
  authService: createUnusedAuthService(),
  verificationService: createUnusedVerificationService(),
  petRepository: createUnusedPetRepository(),
  petPhotoRepository: createUnusedPetPhotoRepository(),
  exerciseRepository: createUnusedExerciseRepository(),
  trainingLogRepository: createUnusedTrainingLogRepository(),
  planRepository: createUnusedPlanRepository(),
  httpConfig: testHttpConfig,
  emailLogId: testEmailLogId,
  rateLimits: unlimitedRateLimits,
  ...overrides,
});
