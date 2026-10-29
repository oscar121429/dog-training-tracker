import {
  API_ERROR_CODES,
  exerciseInputSchema,
  type ApiErrorResponse,
  type ExerciseListResponse,
  type ExerciseResponse,
} from '@dog-training/shared';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/authService.js';
import type { HttpConfig } from '../config/http.js';
import { ExerciseInUseError, type ExerciseRepository } from '../exercises/exerciseRepository.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import { createRequireAuth, getAuthContext } from '../middleware/requireAuth.js';
import { createRequireCsrf } from '../middleware/requireCsrf.js';
import { createRequireJson } from '../middleware/requireJson.js';
import { withValidatedBody } from '../middleware/validateBody.js';

export interface ExercisesRouterDependencies {
  exerciseRepository: ExerciseRepository;
  authService: AuthService;
  httpConfig: HttpConfig;
  logger: SecurityLogger;
}

// Ejercicio inexistente, de otra persona o (al modificar o eliminar) predefinido: la misma respuesta.
const exerciseNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Ejercicio no encontrado' },
};

const exerciseLimitError: ApiErrorResponse = {
  error: {
    code: API_ERROR_CODES.exerciseLimitReached,
    message: 'Has alcanzado el número máximo de ejercicios personalizados',
  },
};

// 409: sesiones de entrenamiento registradas impiden eliminar el ejercicio o quitar un nivel.
const exerciseInUseMessages: Record<ExerciseInUseError['reason'], string> = {
  delete:
    'No se puede eliminar el ejercicio porque tiene sesiones de entrenamiento registradas. Elimina antes esas sesiones.',
  remove_level:
    'No se puede quitar un nivel que tiene sesiones de entrenamiento registradas. Mantén ese nivel en el ejercicio.',
};

const exerciseInUseError = (reason: ExerciseInUseError['reason']): ApiErrorResponse => ({
  error: { code: API_ERROR_CODES.exerciseInUse, message: exerciseInUseMessages[reason] },
});

const exerciseIdSchema = z.uuid();

const notFound = (res: Response): void => {
  res.status(404).json(exerciseNotFoundError);
};

// Catálogo de ejercicios. Todas las rutas exigen sesión (401); las que cambian estado, además, token
// CSRF (403) y Origin exacto (comprobado de forma global en app.ts). La identidad sale SIEMPRE de la
// sesión: el cuerpo es un esquema estricto (sin userId, scope ni slug). Los ejercicios predefinidos
// se pueden leer pero nunca modificar ni eliminar.
export const createExercisesRouter = ({
  exerciseRepository,
  authService,
  httpConfig,
  logger,
}: ExercisesRouterDependencies): Router => {
  const router = Router();
  const requireAuth = createRequireAuth({ authService, httpConfig });
  const requireCsrf = createRequireCsrf(logger);
  const requireJson = createRequireJson(logger);

  router.use(requireAuth);

  router.get('/', async (_req, res) => {
    const { user } = getAuthContext(res);
    const body: ExerciseListResponse = { exercises: await exerciseRepository.list(user.id) };
    res.status(200).json(body);
  });

  router.post(
    '/',
    requireCsrf,
    requireJson,
    withValidatedBody(exerciseInputSchema, logger, async (data, req, res) => {
      const { user } = getAuthContext(res);
      const result = await exerciseRepository.create(user.id, data);
      if (!result.created) {
        logger.log('exercise_limit_reached', {
          ...requestLogFields(req),
          status: 409,
          userId: user.id,
        });
        res.status(409).json(exerciseLimitError);
        return;
      }
      const body: ExerciseResponse = { exercise: result.exercise };
      res.status(201).json(body);
    }),
  );

  router.get('/:exerciseId', async (req, res) => {
    const id = exerciseIdSchema.safeParse(req.params.exerciseId);
    if (!id.success) return notFound(res);
    const exercise = await exerciseRepository.get(getAuthContext(res).user.id, id.data);
    if (!exercise) return notFound(res);
    const body: ExerciseResponse = { exercise };
    res.status(200).json(body);
  });

  router.put(
    '/:exerciseId',
    requireCsrf,
    requireJson,
    withValidatedBody(exerciseInputSchema, logger, async (data, req, res) => {
      const id = exerciseIdSchema.safeParse(req.params.exerciseId);
      if (!id.success) return notFound(res);
      try {
        const exercise = await exerciseRepository.update(
          getAuthContext(res).user.id,
          id.data,
          data,
        );
        if (!exercise) return notFound(res);
        const body: ExerciseResponse = { exercise };
        res.status(200).json(body);
      } catch (error) {
        if (!(error instanceof ExerciseInUseError)) throw error;
        res.status(409).json(exerciseInUseError(error.reason));
      }
    }),
  );

  router.delete('/:exerciseId', requireCsrf, async (req, res) => {
    const id = exerciseIdSchema.safeParse(req.params.exerciseId);
    if (!id.success) return notFound(res);
    try {
      const deleted = await exerciseRepository.delete(getAuthContext(res).user.id, id.data);
      if (!deleted) return notFound(res);
      res.status(204).end();
    } catch (error) {
      if (!(error instanceof ExerciseInUseError)) throw error;
      res.status(409).json(exerciseInUseError(error.reason));
    }
  });

  return router;
};
