import type { RequestHandler } from 'express';
import type { HttpConfig } from '../config/http.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

// Defensa en profundidad contra CSRF: en las peticiones que cambian estado, la cabecera Origin debe
// existir y ser EXACTAMENTE el origen de la web (APP_ORIGIN). Se rechaza si falta, si es "null"
// (iframes aislados, algunas redirecciones) o si es cualquier otro valor. Va antes de procesar el
// cuerpo. Los métodos seguros (GET, HEAD, OPTIONS) no se comprueban: no deben tener efectos.
//
// Esta comprobación NO sustituye al token CSRF de las rutas autenticadas (llegará con ellas):
// Origin puede faltar y no distingue aplicaciones del mismo sitio con otro puerto.
//
// La respuesta no devuelve el valor recibido.
export const createOriginCheck =
  (config: HttpConfig, logger: SecurityLogger): RequestHandler =>
  (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    const origin = req.get('origin');
    if (origin !== undefined && origin === config.appOrigin) {
      next();
      return;
    }
    logger.log('origin_rejected', { ...requestLogFields(req), status: 403, origin });
    res.status(403).json({
      error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Origen no permitido' },
    });
  };
