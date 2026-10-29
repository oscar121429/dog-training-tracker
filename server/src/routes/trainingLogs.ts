import {
  API_ERROR_CODES,
  trainingDateIssue,
  trainingDateRange,
  trainingLogEditSchema,
  trainingLogInputSchema,
  trainingLogListQuerySchema,
  TRAINING_LOG_DEFAULT_PAGE_SIZE,
  type ApiErrorDetail,
  type ApiErrorResponse,
  type TrainingLogListResponse,
  type TrainingLogResponse,
} from '@dog-training/shared';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/authService.js';
import type { HttpConfig } from '../config/http.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import { createRequireAuth, getAuthContext } from '../middleware/requireAuth.js';
import { createRequireCsrf } from '../middleware/requireCsrf.js';
import { createRequireJson } from '../middleware/requireJson.js';
import { toSafeDetails, withValidatedBody } from '../middleware/validateBody.js';
import {
  decodeTrainingLogCursor,
  encodeTrainingLogCursor,
} from '../trainingLogs/trainingLogCursor.js';
import type { TrainingLogRepository } from '../trainingLogs/trainingLogRepository.js';

export interface TrainingLogsRouterDependencies {
  trainingLogRepository: TrainingLogRepository;
  authService: AuthService;
  httpConfig: HttpConfig;
  logger: SecurityLogger;
}

// Sesión inexistente o de otra persona: la misma respuesta.
const logNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Sesión de entrenamiento no encontrada' },
};

// Mascota o nivel inexistentes, de otra persona o de un ejercicio privado ajeno: la misma respuesta.
const referencesNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Mascota o nivel no encontrado' },
};

const filterNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Mascota o ejercicio no encontrado' },
};

const logIdSchema = z.uuid();

const notFound = (res: Response): void => {
  res.status(404).json(logNotFoundError);
};

// Sesiones de entrenamiento de la persona autenticada. Todas las rutas exigen sesión (401) y las que
// cambian estado, además, token CSRF (403) y Origin exacto (comprobado de forma global en app.ts). La
// identidad sale SIEMPRE de la sesión: el cuerpo es un esquema estricto (sin userId ni exerciseId; el
// ejercicio se deriva del nivel) y todos los accesos a datos filtran por el usuario autenticado.
// Las observaciones nunca se escriben en los registros.
export const createTrainingLogsRouter = ({
  trainingLogRepository,
  authService,
  httpConfig,
  logger,
}: TrainingLogsRouterDependencies): Router => {
  const router = Router();
  const requireAuth = createRequireAuth({ authService, httpConfig });
  const requireCsrf = createRequireCsrf(logger);
  const requireJson = createRequireJson(logger);

  router.use(requireAuth);

  router.get('/', async (req, res) => {
    const parsed = trainingLogListQuerySchema.safeParse(req.query);
    const cursor =
      parsed.success && parsed.data.cursor !== undefined
        ? decodeTrainingLogCursor(parsed.data.cursor)
        : undefined;
    if (!parsed.success || cursor === null) {
      logger.log('validation_failed', { ...requestLogFields(req), status: 400 });
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Los datos enviados no son válidos',
          details: parsed.success
            ? [{ path: 'cursor', message: 'El cursor no es válido' }]
            : toSafeDetails(parsed.error.issues),
        },
      });
      return;
    }

    const { petId, exerciseId, shift, from, to, limit } = parsed.data;
    const page = await trainingLogRepository.list(getAuthContext(res).user.id, {
      ...(petId !== undefined ? { petId } : {}),
      ...(exerciseId !== undefined ? { exerciseId } : {}),
      ...(shift !== undefined ? { shift } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
      limit: limit ?? TRAINING_LOG_DEFAULT_PAGE_SIZE,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    if (!page) {
      res.status(404).json(filterNotFoundError);
      return;
    }
    const body: TrainingLogListResponse = {
      trainingLogs: page.logs,
      nextCursor: page.nextCursor ? encodeTrainingLogCursor(page.nextCursor) : null,
    };
    res.status(200).json(body);
  });

  router.post(
    '/',
    requireCsrf,
    requireJson,
    withValidatedBody(trainingLogInputSchema, logger, async (data, _req, res) => {
      const trainingLog = await trainingLogRepository.create(getAuthContext(res).user.id, data);
      if (!trainingLog) {
        res.status(404).json(referencesNotFoundError);
        return;
      }
      const body: TrainingLogResponse = { trainingLog };
      res.status(201).json(body);
    }),
  );

  router.get('/:logId', async (req, res) => {
    const id = logIdSchema.safeParse(req.params.logId);
    if (!id.success) return notFound(res);
    const trainingLog = await trainingLogRepository.get(getAuthContext(res).user.id, id.data);
    if (!trainingLog) return notFound(res);
    const body: TrainingLogResponse = { trainingLog };
    res.status(200).json(body);
  });

  router.put(
    '/:logId',
    requireCsrf,
    requireJson,
    // El esquema de edición solo valida el formato de la fecha: el intervalo (hoy – 30 días) se exige
    // aquí únicamente si la fecha CAMBIA respecto a la guardada, que se lee de la base de datos y
    // nunca del cliente. Así se pueden corregir la puntuación y las observaciones de una sesión
    // antigua sin falsear su fecha.
    withValidatedBody(trainingLogEditSchema, logger, async (data, req, res) => {
      const id = logIdSchema.safeParse(req.params.logId);
      if (!id.success) return notFound(res);
      const userId = getAuthContext(res).user.id;

      const stored = await trainingLogRepository.get(userId, id.data);
      if (!stored) return notFound(res);

      const invalid = (details: ApiErrorDetail[]): void => {
        logger.log('validation_failed', { ...requestLogFields(req), status: 400 });
        res.status(400).json({
          error: {
            code: API_ERROR_CODES.validationError,
            message: 'Los datos enviados no son válidos',
            details,
          },
        });
      };

      if (stored.shift !== null) {
        // Registro CON turno: solo se pueden cambiar el nivel (del mismo ejercicio), la puntuación y las
        // observaciones. Mascota, fecha, turno (el cuerpo no puede traerlo) y ejercicio son inmutables.
        const details: ApiErrorDetail[] = [];
        if (data.petId !== stored.petId) {
          details.push({
            path: 'petId',
            message: 'No se puede cambiar la mascota de un registro con turno',
          });
        }
        if (data.trainedOn !== stored.trainedOn) {
          details.push({
            path: 'trainedOn',
            message: 'No se puede cambiar la fecha de un registro con turno',
          });
        }
        if (data.levelId !== stored.levelId) {
          // Solo se acepta un nivel accesible del mismo ejercicio. Uno inexistente o ajeno es un 404,
          // como en el resto de la API; uno de otro ejercicio, un error de validación.
          const exerciseId = await trainingLogRepository.findLevelExerciseId(userId, data.levelId);
          if (exerciseId === null) return notFound(res);
          if (exerciseId !== stored.exerciseId) {
            details.push({
              path: 'levelId',
              message: 'El nivel debe ser del mismo ejercicio del registro',
            });
          }
        }
        if (details.length > 0) return invalid(details);
      } else if (data.trainedOn !== stored.trainedOn) {
        const issue = trainingDateIssue(data.trainedOn);
        if (issue !== null) return invalid([{ path: 'trainedOn', message: issue }]);
      }

      // Defensa en profundidad: la sentencia vuelve a comprobar, de forma atómica y contra la fecha
      // guardada en ese instante, que una fecha cambiada está dentro del intervalo.
      const trainingLog = await trainingLogRepository.update(
        userId,
        id.data,
        data,
        trainingDateRange(),
      );
      // La sesión ya no existe o no es suya, o la mascota o el nivel nuevos no son accesibles.
      if (!trainingLog) return notFound(res);
      const body: TrainingLogResponse = { trainingLog };
      res.status(200).json(body);
    }),
  );

  router.delete('/:logId', requireCsrf, async (req, res) => {
    const id = logIdSchema.safeParse(req.params.logId);
    if (!id.success) return notFound(res);
    const deleted = await trainingLogRepository.delete(getAuthContext(res).user.id, id.data);
    if (!deleted) return notFound(res);
    res.status(204).end();
  });

  return router;
};
