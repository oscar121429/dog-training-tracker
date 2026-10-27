import {
  loginRequestSchema,
  registerRequestSchema,
  type ApiErrorResponse,
  type AuthSessionResponse,
} from '@dog-training/shared';
import { Router, type Request, type RequestHandler } from 'express';
import type { AuthService } from '../auth/authService.js';
import type { HttpConfig } from '../config/http.js';
import { readSessionCookie } from '../http/requestCookies.js';
import { clearSessionCookie, setSessionCookie } from '../http/sessionCookie.js';
import type { EmailLogId } from '../logging/emailLogId.js';
import { errorCodeOf, requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import { createRequireAuth, getAuthContext } from '../middleware/requireAuth.js';
import { createRequireCsrf } from '../middleware/requireCsrf.js';
import { createRequireJson } from '../middleware/requireJson.js';
import { withValidatedBody } from '../middleware/validateBody.js';

export interface AuthRouterDependencies {
  authService: AuthService;
  httpConfig: HttpConfig;
  logger: SecurityLogger;
  emailLogId: EmailLogId;
  // Límite de fallos de login por correo + IP. Va después de analizar el cuerpo (usa el correo).
  loginEmailIpLimiter: RequestHandler;
}

const emailTakenError: ApiErrorResponse = {
  error: { code: 'EMAIL_TAKEN', message: 'Ya existe una cuenta con ese correo' },
};

const passwordTooCommonError: ApiErrorResponse = {
  error: {
    code: 'PASSWORD_TOO_COMMON',
    message: 'Esa contraseña es demasiado común. Elige otra',
  },
};

// Respuesta única para cuenta inexistente y contraseña incorrecta: indistinguibles.
const invalidCredentialsError: ApiErrorResponse = {
  error: { code: 'INVALID_CREDENTIALS', message: 'Correo o contraseña incorrectos' },
};

export const createAuthRouter = ({
  authService,
  httpConfig,
  logger,
  emailLogId,
  loginEmailIpLimiter,
}: AuthRouterDependencies): Router => {
  const router = Router();
  const requireJson = createRequireJson(logger);
  const requireAuth = createRequireAuth({ authService, httpConfig });
  const requireCsrf = createRequireCsrf(logger);

  // Revoca la sesión que traiga la petición (si trae una cookie bien formada) tras un registro o login
  // CORRECTO, para no dejar sesiones huérfanas en el servidor cuando el navegador sobrescribe la
  // cookie. Es de mejor esfuerzo y NUNCA lanza:
  //  - Se ejecuta DESPUÉS de crear la sesión nueva (que ya está confirmada): si la revocación falla,
  //    la respuesta sigue siendo el éxito de la operación (devolver un 500 sería ambiguo, porque la
  //    cuenta y la sesión nuevas ya existen) y se registra session_revocation_failed. La sesión
  //    anterior, que era del propio cliente, caduca por sí sola (7 días de inactividad / 30 días).
  //  - No se hace antes ni sin credenciales válidas: una petición fallida no puede cerrar la sesión
  //    de nadie.
  const revokePreviousSession = async (req: Request): Promise<void> => {
    const reading = readSessionCookie(req.headers.cookie, httpConfig.sessionCookie.name);
    if (reading.kind !== 'present') return;
    try {
      await authService.logout(reading.sessionId);
    } catch (error) {
      logger.log('session_revocation_failed', {
        ...requestLogFields(req),
        errorCode: errorCodeOf(error),
      });
    }
  };

  // Ruta anónima que crea una sesión. Protecciones (en este orden, antes de llegar aquí): cabeceras
  // de seguridad, Origin exacto, límite de registros por IP, límite y análisis del cuerpo. Aquí:
  // Content-Type JSON y esquema Zod. No lleva token CSRF porque aún no existe sesión: ver
  // docs/architecture.md.
  router.post(
    '/register',
    requireJson,
    withValidatedBody(registerRequestSchema, logger, async (body, req, res) => {
      // Un error de infraestructura se propaga (Express 5 lo reenvía al manejador de errores: 500
      // genérico) y, al lanzar antes de este punto, nunca se emite cookie.
      const result = await authService.register(body);

      if (!result.ok) {
        switch (result.error) {
          case 'EMAIL_TAKEN':
            logger.log('register_email_taken', { ...requestLogFields(req), status: 409 });
            res.status(409).json(emailTakenError);
            return;
          case 'PASSWORD_TOO_COMMON':
            logger.log('register_password_too_common', { ...requestLogFields(req), status: 400 });
            res.status(400).json(passwordTooCommonError);
            return;
        }
      }

      // Solo tras confirmarse el registro: el identificador de sesión viaja ÚNICAMENTE en la cookie
      // HttpOnly. El cuerpo lleva el usuario público y el token CSRF, nunca el identificador.
      setSessionCookie(res, httpConfig.sessionCookie, result.session);
      const response: AuthSessionResponse = {
        user: { id: result.user.id, email: result.user.email },
        csrfToken: result.session.csrfToken,
      };
      await revokePreviousSession(req);
      logger.log('register_succeeded', {
        ...requestLogFields(req),
        status: 201,
        userId: result.user.id,
      });
      res.status(201).json(response);
    }),
  );

  // Ruta anónima que crea una sesión (mismas protecciones que el registro, más el límite de fallos
  // por correo + IP). Cuenta inexistente y contraseña incorrecta devuelven EXACTAMENTE la misma
  // respuesta, y el servicio verifica contra un hash señuelo para igualar los tiempos.
  router.post(
    '/login',
    requireJson,
    loginEmailIpLimiter,
    withValidatedBody(loginRequestSchema, logger, async (body, req, res) => {
      const result = await authService.login(body);

      if (!result.ok) {
        logger.log('login_failed', {
          ...requestLogFields(req),
          status: 401,
          ip: req.ip,
          emailId: emailLogId(body.email),
        });
        res.status(401).json(invalidCredentialsError);
        return;
      }

      // Cada login emite un identificador de sesión y un token CSRF nuevos (anti-fijación).
      setSessionCookie(res, httpConfig.sessionCookie, result.session);
      const response: AuthSessionResponse = {
        user: { id: result.user.id, email: result.user.email },
        csrfToken: result.session.csrfToken,
      };
      await revokePreviousSession(req);
      logger.log('login_succeeded', {
        ...requestLogFields(req),
        status: 200,
        userId: result.user.id,
      });
      res.status(200).json(response);
    }),
  );

  // Sesión actual. Método seguro: sin CSRF. 200 con el usuario y el token CSRF si hay sesión válida;
  // 401 UNAUTHENTICATED en cualquier otro caso (lo decide requireAuth).
  router.get('/session', requireAuth, (_req, res) => {
    const auth = getAuthContext(res);
    const response: AuthSessionResponse = {
      user: { id: auth.user.id, email: auth.user.email },
      csrfToken: auth.csrfToken,
    };
    res.status(200).json(response);
  });

  // Cierre de sesión: operación autenticada que cambia estado, así que exige Origin exacto (global),
  // sesión válida y token CSRF. Solo si la revocación se confirma se borra la cookie y se responde
  // 204. Si falla la base de datos, el error se propaga (500 genérico) y la cookie se CONSERVA: así el
  // cliente no cree haber cerrado la sesión cuando sigue viva en el servidor, y puede reintentar.
  router.post('/logout', requireAuth, requireCsrf, async (req, res) => {
    const auth = getAuthContext(res);
    const reading = readSessionCookie(req.headers.cookie, httpConfig.sessionCookie.name);
    if (reading.kind !== 'present') {
      // Imposible tras requireAuth; si ocurriera, se falla en vez de continuar.
      throw new Error('La cookie de sesión desapareció tras la autenticación');
    }
    await authService.logout(reading.sessionId);
    clearSessionCookie(res, httpConfig.sessionCookie);
    logger.log('logout_succeeded', {
      ...requestLogFields(req),
      status: 204,
      userId: auth.user.id,
    });
    res.status(204).end();
  });

  return router;
};
