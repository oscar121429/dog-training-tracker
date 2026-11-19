import {
  loginRequestSchema,
  registerRequestSchema,
  resendVerificationRequestSchema,
  verifyEmailRequestSchema,
  type ApiErrorResponse,
  type AuthSessionResponse,
  type RegisterResponse,
  type ResendVerificationRequest,
  type VerifyEmailResponse,
} from '@dog-training/shared';
import { Router, type Request, type RequestHandler } from 'express';
import type { AuthService } from '../auth/authService.js';
import type { VerificationService } from '../auth/verificationService.js';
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
  verificationService: VerificationService;
  httpConfig: HttpConfig;
  logger: SecurityLogger;
  emailLogId: EmailLogId;
  // Límite de fallos de login por correo + IP. Va después de analizar el cuerpo (usa el correo).
  loginEmailIpLimiter: RequestHandler;
  // Límite de reenvíos de verificación por correo + IP (cuenta todas las peticiones).
  resendEmailIpLimiter: RequestHandler;
  // Se invoca tras un inicio de sesión correcto (p. ej. para la limpieza oportunista de sesiones en
  // entornos serverless). No se espera, no recibe datos y nunca afecta a la respuesta: si lanzara, se
  // ignora.
  onLoginSucceeded?: () => void;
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

// Contraseña correcta pero correo sin verificar. Genérico: no revela nada más de la cuenta.
const emailNotVerifiedError: ApiErrorResponse = {
  error: {
    code: 'EMAIL_NOT_VERIFIED',
    message: 'Debes verificar tu correo electrónico antes de iniciar sesión',
  },
};

// Enlace inválido, caducado, ya usado o invalidado por un reenvío: indistinguibles.
const invalidVerificationTokenError: ApiErrorResponse = {
  error: {
    code: 'INVALID_VERIFICATION_TOKEN',
    message: 'El enlace de verificación no es válido, ha caducado o ya se ha utilizado',
  },
};

export const createAuthRouter = ({
  authService,
  verificationService,
  httpConfig,
  logger,
  emailLogId,
  loginEmailIpLimiter,
  resendEmailIpLimiter,
  onLoginSucceeded,
}: AuthRouterDependencies): Router => {
  const router = Router();
  const requireJson = createRequireJson(logger);
  const requireAuth = createRequireAuth({ authService, httpConfig });
  const requireCsrf = createRequireCsrf(logger);

  // Revoca la sesión que traiga la petición (si trae una cookie bien formada) tras un login
  // CORRECTO (el registro ya no crea sesión), para no dejar sesiones huérfanas en el servidor cuando el navegador sobrescribe la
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

  // deliver nunca debería lanzar; si lo hiciera, la cuenta ya está creada y no se pierde: se informa
  // de que el correo no salió y la persona puede pedir el reenvío.
  const deliverVerificationEmail = async (
    input: Parameters<VerificationService['deliver']>[0],
  ): Promise<boolean> => {
    try {
      return (await verificationService.deliver(input)).delivered;
    } catch {
      return false;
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

      // La cuenta existe (sin verificar) y su token de verificación también: ambos se crearon en una
      // sola transacción. El registro NO crea sesión ni cookie. Ahora se envía el correo; un fallo
      // del proveedor no deshace nada (deliver nunca lanza): la respuesta indica emailSent=false y
      // la persona puede pedir el reenvío. El token en claro solo viaja en el correo.
      const emailSent = await deliverVerificationEmail({
        userId: result.user.id,
        email: result.user.email,
        token: result.verificationToken,
      });
      const response: RegisterResponse = {
        user: { id: result.user.id, email: result.user.email },
        emailSent,
      };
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
        // EMAIL_NOT_VERIFIED solo llega con la contraseña correcta: 403, sin sesión ni cookie.
        const unverified = result.error === 'EMAIL_NOT_VERIFIED';
        const status = unverified ? 403 : 401;
        logger.log('login_failed', {
          ...requestLogFields(req),
          status,
          ip: req.ip,
          emailId: emailLogId(body.email),
        });
        res.status(status).json(unverified ? emailNotVerifiedError : invalidCredentialsError);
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
      try {
        onLoginSucceeded?.();
      } catch {
        // El mantenimiento posterior al login nunca debe convertir un login correcto en un error.
      }
      res.status(200).json(response);
    }),
  );

  // Confirmación de la verificación: acción EXPLÍCITA (POST) desde la página intermedia del cliente,
  // para que abrir o escanear el enlace del correo no consuma el token. Ruta anónima: Origin exacto,
  // JSON, límite por IP y Zod. No crea sesión: la persona inicia sesión después. Enlace inválido,
  // caducado, ya usado o invalidado: una única respuesta.
  router.post(
    '/verify-email',
    requireJson,
    withValidatedBody(verifyEmailRequestSchema, logger, async (body, req, res) => {
      const result = await verificationService.verify(body.token);

      if (!result.ok) {
        logger.log('verification_token_rejected', { ...requestLogFields(req), status: 400 });
        res.status(400).json(invalidVerificationTokenError);
        return;
      }

      logger.log('email_verified', {
        ...requestLogFields(req),
        status: 200,
        userId: result.userId,
      });
      const response: VerifyEmailResponse = { verified: true };
      res.status(200).json(response);
    }),
  );

  // Reenvío de la verificación. GENÉRICO: siempre 202 con el mismo cuerpo, exista o no la cuenta,
  // esté verificada o no, y se responde ANTES de hacer nada (el trabajo va en segundo plano), así que
  // ni el contenido ni el tiempo de respuesta revelan si un correo está registrado. Límites: por IP
  // (antes de analizar el cuerpo) y por correo + IP, además del enfriamiento por usuario del servicio.
  router.post(
    '/verification/resend',
    requireJson,
    resendEmailIpLimiter,
    withValidatedBody(
      resendVerificationRequestSchema,
      logger,
      (body: ResendVerificationRequest, _req, res) => {
        verificationService.requestResend(body.email);
        res.status(202).json({ status: 'accepted' });
      },
    ),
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
