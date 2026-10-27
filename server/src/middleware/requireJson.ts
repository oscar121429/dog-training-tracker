import type { RequestHandler } from 'express';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';

// Tipo de medio de la cabecera Content-Type, sin parámetros (charset...) y en minúsculas.
const mediaTypeOf = (header: string | undefined): string =>
  (header ?? '').split(';')[0]?.trim().toLowerCase() ?? '';

// Exige Content-Type: application/json (con o sin charset). Un formulario HTML entre sitios solo
// puede enviar urlencoded, multipart o text/plain, y un fetch entre orígenes con JSON exige una
// comprobación previa (preflight) que fallaría porque la API no emite cabeceras CORS: por eso esta
// exigencia forma parte de la protección CSRF de las rutas anónimas que crean sesión.
export const createRequireJson =
  (logger: SecurityLogger): RequestHandler =>
  (req, res, next) => {
    if (mediaTypeOf(req.get('content-type')) === 'application/json') {
      next();
      return;
    }
    logger.log('unsupported_media_type', { ...requestLogFields(req), status: 415 });
    res.status(415).json({
      error: {
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'El tipo de contenido debe ser application/json',
      },
    });
  };
