import {
  API_ERROR_CODES,
  calendarDateInMadrid,
  trainingDateIssue,
  trainingDayQuerySchema,
  trainingDayScoreInputSchema,
  trainingDayScoreParamsSchema,
  type ApiErrorDetail,
  type ApiErrorResponse,
  type TrainingDayResponse,
  type TrainingDayScoreResponse,
} from '@dog-training/shared';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/authService.js';
import type { HttpConfig } from '../config/http.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import { createRequireAuth, getAuthContext } from '../middleware/requireAuth.js';
import { createRequireCsrf } from '../middleware/requireCsrf.js';
import { createRequireJson } from '../middleware/requireJson.js';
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

// Ejercicio o nivel inexistentes o privados de otra persona. Solo se llega aquí si la mascota es del
// usuario.
const exerciseNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Ejercicio no encontrado' },
};

const levelNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Nivel no encontrado' },
};

// El ejercicio es del plan y el turno está activo, pero ese día no tiene puntuación en ese turno.
const scoreNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Puntuación no encontrada' },
};

const shiftDisabledError: ApiErrorResponse = {
  error: { code: API_ERROR_CODES.shiftDisabled, message: 'El turno está desactivado' },
};

const exerciseNotInPlanError: ApiErrorResponse = {
  error: {
    code: API_ERROR_CODES.exerciseNotInPlan,
    message: 'El ejercicio no está en el plan de este turno',
  },
};

const petIdSchema = z.uuid();

const notFound = (res: Response): void => {
  res.status(404).json(petNotFoundError);
};

// Vista diaria de una mascota (se monta en /api/pets/:petId/day). Solo lectura: no crea registros ni
// ceros implícitos. Exige sesión (401); la identidad sale SIEMPRE de la sesión y el repositorio filtra
// por el usuario autenticado. `?date=YYYY-MM-DD` es opcional (por defecto, hoy en Europe/Madrid) y
// admite cualquier fecha real: el intervalo de hoy a 30 días atrás solo restringe la escritura.
// `PUT /:date/shifts/:shift/exercises/:exerciseId` puntúa un ejercicio del plan (idempotente) y además
// exige CSRF (403), JSON (415) y Origin exacto (global en app.ts).
// `DELETE /:date/shifts/:shift/exercises/:exerciseId` quita esa puntuación con las mismas reglas que el
// PUT (es el borrado de «Entrenar»); el borrado libre del Historial es `DELETE /api/training-logs/:id`.
export const createDayRouter = ({
  planRepository,
  authService,
  httpConfig,
  logger,
}: DayRouterDependencies): Router => {
  // mergeParams: `:petId` está en la ruta de montaje.
  const router = Router({ mergeParams: true });
  router.use(createRequireAuth({ authService, httpConfig }));
  const requireCsrf = createRequireCsrf(logger);
  const requireJson = createRequireJson(logger);

  const invalid = (req: Request, res: Response, details: ApiErrorDetail[]): void => {
    logger.log('validation_failed', { ...requestLogFields(req), status: 400 });
    res.status(400).json({
      error: {
        code: API_ERROR_CODES.validationError,
        message: 'Los datos enviados no son válidos',
        details,
      },
    });
  };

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

  // Orden de las comprobaciones: sesión (401), CSRF (403), JSON (415), ruta y cuerpo (400), intervalo
  // de fechas (400), y ya con la base de datos: mascota (404), ejercicio y nivel (404), nivel de otro
  // ejercicio (400), turno desactivado (409) y ejercicio fuera del plan (409).
  router.put<{ petId: string; date: string; shift: string; exerciseId: string }>(
    '/:date/shifts/:shift/exercises/:exerciseId',
    requireCsrf,
    requireJson,
    async (req, res) => {
      const params = trainingDayScoreParamsSchema.safeParse(req.params);
      if (!params.success) {
        // Un identificador mal formado es como uno inexistente (404, igual que en el resto de rutas de
        // mascotas); fecha o turno mal formados son un 400.
        const paths = new Set(params.error.issues.map((issue) => String(issue.path[0])));
        if (paths.has('petId')) return notFound(res);
        if (paths.has('date') || paths.has('shift')) {
          return invalid(req, res, toSafeDetails(params.error.issues));
        }
        res.status(404).json(exerciseNotFoundError);
        return;
      }
      const body = trainingDayScoreInputSchema.safeParse(req.body);
      if (!body.success) return invalid(req, res, toSafeDetails(body.error.issues));
      // Solo se puntúa de hoy a hace 30 días (Europe/Madrid): las puntuaciones más antiguas se corrigen
      // desde el Historial.
      const dateIssue = trainingDateIssue(params.data.date);
      if (dateIssue !== null) return invalid(req, res, [{ path: 'date', message: dateIssue }]);

      const { petId, date, shift, exerciseId } = params.data;
      const result = await planRepository.scoreExercise(
        getAuthContext(res).user.id,
        petId,
        date,
        shift,
        exerciseId,
        body.data,
      );
      if (!result.scored) {
        switch (result.reason) {
          case 'pet_not_found':
            return notFound(res);
          case 'exercise_not_found':
            res.status(404).json(exerciseNotFoundError);
            return;
          case 'level_not_found':
            res.status(404).json(levelNotFoundError);
            return;
          case 'level_exercise_mismatch':
            return invalid(req, res, [
              { path: 'levelId', message: 'El nivel debe ser del ejercicio indicado' },
            ]);
          case 'shift_disabled':
            res.status(409).json(shiftDisabledError);
            return;
          case 'exercise_not_in_plan':
            res.status(409).json(exerciseNotInPlanError);
            return;
        }
      }
      const response: TrainingDayScoreResponse = { trainingLog: result.trainingLog };
      res.status(200).json(response);
    },
  );

  // Quita la puntuación de un ejercicio en un turno y fecha. Sin cuerpo, así que no exige JSON. Orden de
  // las comprobaciones, el mismo que el PUT salvo lo que depende del cuerpo (nivel): sesión (401), CSRF
  // (403), ruta (400; un identificador mal formado, 404), intervalo de fechas (400) y, ya con la base de
  // datos: mascota (404), ejercicio (404), turno desactivado (409), ejercicio fuera del plan (409) y, por
  // último, puntuación inexistente (404). Solo borra la de ese turno: nunca otros turnos, otras fechas ni
  // registros sin turno. Responde 204 sin cuerpo.
  router.delete<{ petId: string; date: string; shift: string; exerciseId: string }>(
    '/:date/shifts/:shift/exercises/:exerciseId',
    requireCsrf,
    async (req, res) => {
      const params = trainingDayScoreParamsSchema.safeParse(req.params);
      if (!params.success) {
        const paths = new Set(params.error.issues.map((issue) => String(issue.path[0])));
        if (paths.has('petId')) return notFound(res);
        if (paths.has('date') || paths.has('shift')) {
          return invalid(req, res, toSafeDetails(params.error.issues));
        }
        res.status(404).json(exerciseNotFoundError);
        return;
      }
      const dateIssue = trainingDateIssue(params.data.date);
      if (dateIssue !== null) return invalid(req, res, [{ path: 'date', message: dateIssue }]);

      const { petId, date, shift, exerciseId } = params.data;
      const result = await planRepository.deleteScore(
        getAuthContext(res).user.id,
        petId,
        date,
        shift,
        exerciseId,
      );
      if (!result.removed) {
        switch (result.reason) {
          case 'pet_not_found':
            return notFound(res);
          case 'exercise_not_found':
            res.status(404).json(exerciseNotFoundError);
            return;
          case 'shift_disabled':
            res.status(409).json(shiftDisabledError);
            return;
          case 'exercise_not_in_plan':
            res.status(409).json(exerciseNotInPlanError);
            return;
          case 'score_not_found':
            res.status(404).json(scoreNotFoundError);
            return;
        }
      }
      res.status(204).end();
    },
  );

  return router;
};
