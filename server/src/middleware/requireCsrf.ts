import type { RequestHandler } from 'express';
import { csrfTokensMatch } from '../auth/sessionTokens.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import { getAuthContext } from './requireAuth.js';

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

// Token CSRF de las operaciones AUTENTICADAS que cambian estado: la cabecera X-CSRF-Token debe
// coincidir con el token de la sesión (el que recibió el cliente al registrarse, iniciar sesión o
// consultar GET /api/auth/session), comparado en tiempo constante con csrfTokensMatch.
//
// Ausente, vacío, repetido (Node une las cabeceras duplicadas con coma, así que no coincide) o
// incorrecto: 403 CSRF_INVALID, sin reflejar el valor recibido. Los métodos seguros no se comprueban.
// Debe ir DESPUÉS de requireAuth: sin sesión la respuesta es 401, no 403.
export const createRequireCsrf =
  (logger: SecurityLogger): RequestHandler =>
  (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    const auth = getAuthContext(res);
    if (csrfTokensMatch(auth.csrfToken, req.get('x-csrf-token'))) {
      next();
      return;
    }
    logger.log('csrf_rejected', {
      ...requestLogFields(req),
      status: 403,
      userId: auth.user.id,
      ip: req.ip,
    });
    res.status(403).json({ error: { code: 'CSRF_INVALID', message: 'Token CSRF no válido' } });
  };
