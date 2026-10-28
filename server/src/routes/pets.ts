import {
  API_ERROR_CODES,
  petInputSchema,
  type ApiErrorResponse,
  type PetListResponse,
  type PetResponse,
} from '@dog-training/shared';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/authService.js';
import type { HttpConfig } from '../config/http.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import { createRequireAuth, getAuthContext } from '../middleware/requireAuth.js';
import { createRequireCsrf } from '../middleware/requireCsrf.js';
import { createRequireJson } from '../middleware/requireJson.js';
import { withValidatedBody } from '../middleware/validateBody.js';
import type { PetRepository } from '../pets/petRepository.js';

export interface PetsRouterDependencies {
  petRepository: PetRepository;
  authService: AuthService;
  httpConfig: HttpConfig;
  logger: SecurityLogger;
}

// Mascota inexistente o de otra persona: la misma respuesta.
const petNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Mascota no encontrada' },
};

const petLimitError: ApiErrorResponse = {
  error: {
    code: API_ERROR_CODES.petLimitReached,
    message: 'Has alcanzado el número máximo de mascotas',
  },
};

const petIdSchema = z.uuid();

const notFound = (res: Response): void => {
  res.status(404).json(petNotFoundError);
};

// CRUD de las mascotas de la persona autenticada. Todas las rutas exigen sesión (401) y las que
// cambian estado, además, token CSRF (403) y Origin exacto (comprobado de forma global en app.ts). La
// identidad sale SIEMPRE de la sesión: el cuerpo es un esquema estricto y no admite un userId.
export const createPetsRouter = ({
  petRepository,
  authService,
  httpConfig,
  logger,
}: PetsRouterDependencies): Router => {
  const router = Router();
  const requireAuth = createRequireAuth({ authService, httpConfig });
  const requireCsrf = createRequireCsrf(logger);
  const requireJson = createRequireJson(logger);

  router.use(requireAuth);

  router.get('/', async (_req, res) => {
    const { user } = getAuthContext(res);
    const body: PetListResponse = { pets: await petRepository.list(user.id) };
    res.status(200).json(body);
  });

  router.post(
    '/',
    requireCsrf,
    requireJson,
    withValidatedBody(petInputSchema, logger, async (data, req, res) => {
      const { user } = getAuthContext(res);
      const result = await petRepository.create(user.id, data);
      if (!result.created) {
        logger.log('pet_limit_reached', { ...requestLogFields(req), status: 409, userId: user.id });
        res.status(409).json(petLimitError);
        return;
      }
      const body: PetResponse = { pet: result.pet };
      res.status(201).json(body);
    }),
  );

  router.get('/:petId', async (req, res) => {
    const id = petIdSchema.safeParse(req.params.petId);
    if (!id.success) return notFound(res);
    const pet = await petRepository.get(getAuthContext(res).user.id, id.data);
    if (!pet) return notFound(res);
    const body: PetResponse = { pet };
    res.status(200).json(body);
  });

  router.put(
    '/:petId',
    requireCsrf,
    requireJson,
    withValidatedBody(petInputSchema, logger, async (data, req, res) => {
      const id = petIdSchema.safeParse(req.params.petId);
      if (!id.success) return notFound(res);
      const pet = await petRepository.update(getAuthContext(res).user.id, id.data, data);
      if (!pet) return notFound(res);
      const body: PetResponse = { pet };
      res.status(200).json(body);
    }),
  );

  router.delete('/:petId', requireCsrf, async (req, res) => {
    const id = petIdSchema.safeParse(req.params.petId);
    if (!id.success) return notFound(res);
    const deleted = await petRepository.delete(getAuthContext(res).user.id, id.data);
    if (!deleted) return notFound(res);
    res.status(204).end();
  });

  return router;
};
