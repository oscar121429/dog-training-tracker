import {
  API_ERROR_CODES,
  PET_PHOTO_MAX_BYTES,
  PET_PHOTO_MESSAGES,
  inspectPetPhoto,
  isPetPhotoContentType,
  type ApiErrorResponse,
} from '@dog-training/shared';
import express, { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/authService.js';
import type { HttpConfig } from '../config/http.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import { createRequireAuth, getAuthContext } from '../middleware/requireAuth.js';
import { createRequireCsrf } from '../middleware/requireCsrf.js';
import type { PetPhotoRepository } from '../pets/petPhotoRepository.js';
import { stripImageMetadata } from '../pets/stripImageMetadata.js';

export interface PetPhotoRouterDependencies {
  petPhotoRepository: PetPhotoRepository;
  authService: AuthService;
  httpConfig: HttpConfig;
  logger: SecurityLogger;
}

const notFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Fotografía no encontrada' },
};
// Mascota inexistente o de otra persona: la misma respuesta que en /api/pets.
const petNotFoundError: ApiErrorResponse = {
  error: { code: 'NOT_FOUND', message: 'Mascota no encontrada' },
};

const petIdSchema = z.uuid();

const mediaTypeOf = (header: string | undefined): string =>
  (header ?? '').split(';')[0]?.trim().toLowerCase() ?? '';

// Fotografía de perfil de una mascota (/api/pets/:petId/photo):
//  - GET: la imagen (binaria). Exige sesión y que la mascota sea del usuario. Se sirve con ETag y, si la
//    URL lleva la versión actual (?v=), con caché privada de larga duración; sin ella, se revalida.
//  - PUT: crea o reemplaza. Cuerpo BINARIO (no JSON ni base64) con Content-Type image/jpeg|png|webp, de
//    hasta 512 KB. El tipo declarado solo se usa para rechazar lo evidentemente ajeno (y como defensa
//    CSRF: un tipo no «simple» obliga a una comprobación previa que esta API no autoriza); el contenido se
//    valida de verdad (firma del formato, dimensiones, cuadrada) con inspectPetPhoto.
//  - DELETE: elimina la fotografía (vuelve el avatar predeterminado).
// PUT y DELETE exigen además token CSRF; el Origin se comprueba de forma global en app.ts.
export const createPetPhotoRouter = ({
  petPhotoRepository,
  authService,
  httpConfig,
  logger,
}: PetPhotoRouterDependencies): Router => {
  const router = Router({ mergeParams: true });
  const requireAuth = createRequireAuth({ authService, httpConfig });
  const requireCsrf = createRequireCsrf(logger);

  const requireImageType: RequestHandler = (req, res, next) => {
    if (isPetPhotoContentType(mediaTypeOf(req.get('content-type')))) {
      next();
      return;
    }
    logger.log('unsupported_media_type', { ...requestLogFields(req), status: 415 });
    res.status(415).json({
      error: {
        code: API_ERROR_CODES.unsupportedMediaType,
        message: 'El tipo de contenido debe ser image/jpeg, image/png o image/webp',
      },
    });
  };

  // Un límite más por encima del de JSON; un exceso lo traduce el manejador de errores a 413.
  const rawBody = express.raw({ type: () => true, limit: PET_PHOTO_MAX_BYTES });

  const petIdOf = (req: Request): string | null => {
    const parsed = petIdSchema.safeParse(req.params.petId);
    return parsed.success ? parsed.data : null;
  };
  const sendPetNotFound = (res: Response): void => {
    res.status(404).json(petNotFoundError);
  };

  router.use(requireAuth);

  router.get('/', async (req, res) => {
    const petId = petIdOf(req);
    if (petId === null) return sendPetNotFound(res);
    const photo = await petPhotoRepository.get(getAuthContext(res).user.id, petId);
    if (!photo) {
      res.status(404).json(notFoundError);
      return;
    }
    const upToDate = req.query.v === String(photo.version);
    res.set({
      'Content-Type': photo.contentType,
      'Content-Disposition': 'inline',
      ETag: `"${photo.version}"`,
      // Con la versión en la URL el contenido no puede cambiar: caché privada (nunca compartida).
      'Cache-Control': upToDate ? 'private, max-age=31536000, immutable' : 'private, no-cache',
    });
    res.status(200).send(photo.data);
  });

  router.put('/', requireCsrf, requireImageType, rawBody, async (req, res) => {
    const petId = petIdOf(req);
    if (petId === null) return sendPetNotFound(res);
    const body: unknown = req.body;
    const bytes = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
    const inspection = inspectPetPhoto(bytes);
    if (!inspection.ok) {
      logger.log('validation_failed', { ...requestLogFields(req), status: 400 });
      const tooLarge = inspection.reason === 'too_large';
      res.status(tooLarge ? 413 : 400).json({
        error: {
          code: tooLarge ? 'PAYLOAD_TOO_LARGE' : API_ERROR_CODES.invalidImage,
          message: PET_PHOTO_MESSAGES[inspection.reason],
        },
      } satisfies ApiErrorResponse);
      return;
    }
    // Se guarda SIN metadatos (EXIF con ubicación GPS, XMP, comentarios...), aunque el cliente ya los quite.
    const clean = stripImageMetadata(bytes, inspection.contentType);
    if (clean === null) {
      logger.log('validation_failed', { ...requestLogFields(req), status: 400 });
      res.status(400).json({
        error: { code: API_ERROR_CODES.invalidImage, message: PET_PHOTO_MESSAGES.unreadable },
      } satisfies ApiErrorResponse);
      return;
    }
    const saved = await petPhotoRepository.put(getAuthContext(res).user.id, petId, {
      contentType: inspection.contentType,
      data: clean,
      width: inspection.width,
      height: inspection.height,
    });
    if (!saved) return sendPetNotFound(res);
    res.status(200).json({ photoUrl: `/api/pets/${petId}/photo?v=${saved.version}` });
  });

  router.delete('/', requireCsrf, async (req, res) => {
    const petId = petIdOf(req);
    if (petId === null) return sendPetNotFound(res);
    const deleted = await petPhotoRepository.delete(getAuthContext(res).user.id, petId);
    if (!deleted) {
      res.status(404).json(notFoundError);
      return;
    }
    res.status(204).end();
  });

  return router;
};
