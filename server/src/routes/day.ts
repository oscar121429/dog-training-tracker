import {
  API_ERROR_CODES,
  calendarDateInMadrid,
  trainingDayQuerySchema,
  type ApiErrorResponse,
  type TrainingDayResponse,
} from '@dog-training/shared';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/authService.js';
import type { HttpConfig } from '../config/http.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import { createRequireAuth, getAuthContext } from '../middleware/requireAuth.js';
import { toSafeDetails } from '../middleware/validateBody.js';
import type { PlanRepository } from '../trainingPlan/planRepository.js';

export interface DayRouterDependencies {
  planRepository: PlanRepository;
  authService: AuthService;
  httpConfig: HttpConfig;
  logger: SecurityLogger;
}

// Mascota inexistente o de otra persona: la misma respuesta que en /api/pets.
const petNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Mascota no encontrada' },
};

const petIdSchema = z.uuid();

const notFound = (res: Response): void => {
  res.status(404).json(petNotFoundError);
};

// Vista diaria de una mascota (se monta en /api/pets/:petId/day). Solo lectura: no crea registros ni
// ceros implícitos. Exige sesión (401); la identidad sale SIEMPRE de la sesión y el repositorio filtra
// por el usuario autenticado. `?date=YYYY-MM-DD` es opcional (por defecto, hoy en Europe/Madrid) y
// admite cualquier fecha real: el intervalo de hoy a 30 días atrás solo restringe la escritura.
export const createDayRouter = ({
  planRepository,
  authService,
  httpConfig,
  logger,
}: DayRouterDependencies): Router => {
  // mergeParams: `:petId` está en la ruta de montaje.
  const router = Router({ mergeParams: true });
  router.use(createRequireAuth({ authService, httpConfig }));

  router.get<{ petId: string }>('/', async (req, res) => {
    const query = trainingDayQuerySchema.safeParse(req.query);
    if (!query.success) {
      logger.log('validation_failed', { ...requestLogFields(req), status: 400 });
      res.status(400).json({
        error: {
          code: API_ERROR_CODES.validationError,
          message: 'Los datos enviados no son válidos',
          details: toSafeDetails(query.error.issues),
        },
      });
      return;
    }

    const id = petIdSchema.safeParse(req.params.petId);
    if (!id.success) return notFound(res);
    const date = query.data.date ?? calendarDateInMadrid();
    const day = await planRepository.getDay(getAuthContext(res).user.id, id.data, date);
    if (!day) return notFound(res);
    const body: TrainingDayResponse = { day };
    res.status(200).json(body);
  });

  return router;
};
