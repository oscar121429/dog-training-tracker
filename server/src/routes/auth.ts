import {
  registerRequestSchema,
  type ApiErrorResponse,
  type RegisterResponse,
} from '@dog-training/shared';
import { Router } from 'express';
import type { AuthService } from '../auth/authService.js';
import type { HttpConfig } from '../config/http.js';
import { setSessionCookie } from '../http/sessionCookie.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import { createRequireJson } from '../middleware/requireJson.js';
import { withValidatedBody } from '../middleware/validateBody.js';

export interface AuthRouterDependencies {
  authService: AuthService;
  httpConfig: HttpConfig;
  logger: SecurityLogger;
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

export const createAuthRouter = ({
  authService,
  httpConfig,
  logger,
}: AuthRouterDependencies): Router => {
  const router = Router();

  // Ruta anónima que crea una sesión. Protecciones (en este orden, antes de llegar aquí): cabeceras
  // de seguridad, Origin exacto, límite y análisis del cuerpo. Aquí: Content-Type JSON y esquema Zod.
  // No lleva token CSRF porque aún no existe sesión: ver docs/architecture.md.
  router.post(
    '/register',
    createRequireJson(logger),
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
      const response: RegisterResponse = {
        user: { id: result.user.id, email: result.user.email },
        csrfToken: result.session.csrfToken,
      };
      logger.log('register_succeeded', {
        ...requestLogFields(req),
        status: 201,
        userId: result.user.id,
      });
      res.status(201).json(response);
    }),
  );

  return router;
};
