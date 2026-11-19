import { API_ERROR_CODES, type ApiErrorResponse } from '@dog-training/shared';
import type { RequestHandler } from 'express';
import type { HttpConfig } from '../config/http.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';

const registrationClosedError: ApiErrorResponse = {
  error: {
    code: API_ERROR_CODES.registrationClosed,
    message: 'La creación de cuentas no está disponible temporalmente',
  },
};

// Cierra el registro de cuentas nuevas. La decisión sale solo de la configuración del entorno
// (REGISTRATION_OPEN, leída al arrancar): no existe ninguna ruta ni parámetro que la cambie.
//
// Se monta DESPUÉS de la comprobación de Origin y ANTES del límite de peticiones y del análisis del
// cuerpo: una petición rechazada aquí no consume cupo ni se procesa. La respuesta no depende del
// cuerpo ni revela nada de la cuenta (ni de la configuración).
export const createRequireRegistrationOpen =
  (config: HttpConfig, logger: SecurityLogger): RequestHandler =>
  (req, res, next) => {
    if (config.registrationOpen) {
      next();
      return;
    }
    logger.log('register_closed', { ...requestLogFields(req), status: 403 });
    res.status(403).json(registrationClosedError);
  };
