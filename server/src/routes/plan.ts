import {
  API_ERROR_CODES,
  MAX_PLAN_EXERCISES_PER_SHIFT,
  trainingPlanInputSchema,
  type ApiErrorResponse,
  type TrainingPlanResponse,
} from '@dog-training/shared';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/authService.js';
import type { HttpConfig } from '../config/http.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import { createRequireAuth, getAuthContext } from '../middleware/requireAuth.js';
import { createRequireCsrf } from '../middleware/requireCsrf.js';
import { createRequireJson } from '../middleware/requireJson.js';
import { toSafeDetails } from '../middleware/validateBody.js';
import { isPlanLimitExceeded } from '../trainingPlan/planLimit.js';
import type { PlanRepository } from '../trainingPlan/planRepository.js';

export interface PlanRouterDependencies {
  planRepository: PlanRepository;
  authService: AuthService;
  httpConfig: HttpConfig;
  logger: SecurityLogger;
}

// Mascota inexistente o de otra persona: la misma respuesta que en /api/pets.
const petNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Mascota no encontrada' },
};

// Ejercicio inexistente o privado de otra persona. Solo se llega aquí si la mascota es del usuario.
const exerciseNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Ejercicio no encontrado' },
};

const planLimitError: ApiErrorResponse = {
  error: {
    code: API_ERROR_CODES.planLimitReached,
    message: `Un turno admite como máximo ${MAX_PLAN_EXERCISES_PER_SHIFT} ejercicios`,
  },
};

const petIdSchema = z.uuid();

const notFound = (res: Response): void => {
  res.status(404).json(petNotFoundError);
};

// Plan de entrenamiento de una mascota (se monta en /api/pets/:petId/plan). Todas las rutas exigen
// sesión (401) y la que cambia estado, además, token CSRF (403), JSON (415) y Origin exacto (comprobado
// de forma global en app.ts). La identidad sale SIEMPRE de la sesión: el cuerpo es un esquema estricto
// (sin userId) y el repositorio filtra por el usuario autenticado.
export const createPlanRouter = ({
  planRepository,
  authService,
  httpConfig,
  logger,
}: PlanRouterDependencies): Router => {
  // mergeParams: `:petId` está en la ruta de montaje.
  const router = Router({ mergeParams: true });
  const requireAuth = createRequireAuth({ authService, httpConfig });
  const requireCsrf = createRequireCsrf(logger);
  const requireJson = createRequireJson(logger);

  router.use(requireAuth);

  router.get<{ petId: string }>('/', async (req, res) => {
    const id = petIdSchema.safeParse(req.params.petId);
    if (!id.success) return notFound(res);
    const plan = await planRepository.getPlan(getAuthContext(res).user.id, id.data);
    if (!plan) return notFound(res);
    const body: TrainingPlanResponse = { plan };
    res.status(200).json(body);
  });

  router.put<{ petId: string }>('/', requireCsrf, requireJson, async (req, res) => {
    const parsed = trainingPlanInputSchema.safeParse(req.body);
    if (!parsed.success) {
      // Más de 30 ejercicios en un turno (y nada más): 409 en lugar del 400 genérico. No se registra
      // ningún evento de seguridad (no existe `plan_limit_reached`).
      if (isPlanLimitExceeded(parsed.error.issues)) {
        res.status(409).json(planLimitError);
        return;
      }
      logger.log('validation_failed', { ...requestLogFields(req), status: 400 });
      res.status(400).json({
        error: {
          code: API_ERROR_CODES.validationError,
          message: 'Los datos enviados no son válidos',
          details: toSafeDetails(parsed.error.issues),
        },
      });
      return;
    }

    const id = petIdSchema.safeParse(req.params.petId);
    if (!id.success) return notFound(res);
    const result = await planRepository.replacePlan(
      getAuthContext(res).user.id,
      id.data,
      parsed.data,
    );
    if (!result.replaced) {
      res
        .status(404)
        .json(result.reason === 'pet_not_found' ? petNotFoundError : exerciseNotFoundError);
      return;
    }
    const body: TrainingPlanResponse = { plan: result.plan };
    res.status(200).json(body);
  });

  return router;
};
