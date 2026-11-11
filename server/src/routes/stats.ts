import {
  resolveTrainingStatsRange,
  trainingStatsQuerySchema,
  trainingStatsRangeIssue,
  type ApiErrorResponse,
  type TrainingStatsResponse,
} from '@dog-training/shared';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/authService.js';
import type { HttpConfig } from '../config/http.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import { createRequireAuth, getAuthContext } from '../middleware/requireAuth.js';
import { toSafeDetails } from '../middleware/validateBody.js';
import type { TrainingLogRepository } from '../trainingLogs/trainingLogRepository.js';

export interface StatsRouterDependencies {
  trainingLogRepository: TrainingLogRepository;
  authService: AuthService;
  httpConfig: HttpConfig;
  logger: SecurityLogger;
}

// Mascota inexistente o de otra persona, o ejercicio no accesible: la misma respuesta que el listado
// del historial con esos filtros.
const notFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Mascota o ejercicio no encontrado' },
};

const petIdSchema = z.uuid();

// Estadísticas de una mascota (se monta en /api/pets/:petId/stats). Solo lectura: exige sesión (401);
// la identidad sale SIEMPRE de la sesión y el repositorio filtra por el usuario autenticado. No hay
// escrituras, así que no aplica CSRF (403). Parámetros: `from`, `to` (por defecto, los últimos 30 días
// hasta hoy en Europe/Madrid), `exerciseId` y `shift`, todos opcionales.
export const createStatsRouter = ({
  trainingLogRepository,
  authService,
  httpConfig,
  logger,
}: StatsRouterDependencies): Router => {
  // mergeParams: `:petId` está en la ruta de montaje.
  const router = Router({ mergeParams: true });
  router.use(createRequireAuth({ authService, httpConfig }));

  const notFound = (res: Response): void => {
    res.status(404).json(notFoundError);
  };

  router.get<{ petId: string }>('/', async (req, res) => {
    const invalid = (details: { path: string; message: string }[]): void => {
      logger.log('validation_failed', { ...requestLogFields(req), status: 400 });
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Los datos enviados no son válidos',
          details,
        },
      });
    };

    const query = trainingStatsQuerySchema.safeParse(req.query);
    if (!query.success) return invalid(toSafeDetails(query.error.issues));

    // Con solo una de las fechas, el intervalo se completa con el valor por defecto y se valida ya
    // resuelto (el esquema solo puede comprobar el caso en que vienen las dos).
    const range = resolveTrainingStatsRange(query.data);
    const rangeIssue = trainingStatsRangeIssue(range);
    if (rangeIssue !== null) {
      return invalid([
        { path: query.data.from !== undefined ? 'from' : 'to', message: rangeIssue },
      ]);
    }

    const petId = petIdSchema.safeParse(req.params.petId);
    if (!petId.success) return notFound(res);

    const { exerciseId, shift } = query.data;
    const data = await trainingLogRepository.getStats(getAuthContext(res).user.id, {
      petId: petId.data,
      ...range,
      ...(exerciseId !== undefined ? { exerciseId } : {}),
      ...(shift !== undefined ? { shift } : {}),
    });
    if (!data) return notFound(res);
    const body: TrainingStatsResponse = { stats: { ...range, ...data } };
    res.status(200).json(body);
  });

  return router;
};
