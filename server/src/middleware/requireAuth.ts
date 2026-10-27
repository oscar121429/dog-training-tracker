import type { ApiErrorResponse } from '@dog-training/shared';
import type { RequestHandler, Response } from 'express';
import type { AuthService } from '../auth/authService.js';
import type { HttpConfig } from '../config/http.js';
import { readSessionCookie } from '../http/requestCookies.js';
import { clearSessionCookie } from '../http/sessionCookie.js';

// Datos de la sesión autenticada que los manejadores posteriores leen con getAuthContext(). NO incluye
// el identificador de sesión (ni su hash): quien lo necesite (logout) vuelve a leer la cookie.
export interface AuthContext {
  user: { id: string; email: string };
  csrfToken: string;
  expiresAt: Date;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      auth?: AuthContext;
    }
  }
}

export const getAuthContext = (res: Response): AuthContext => {
  const auth = res.locals.auth;
  if (!auth) throw new Error('requireAuth no se ha ejecutado antes de esta ruta');
  return auth;
};

export const unauthenticatedError: ApiErrorResponse = {
  error: { code: 'UNAUTHENTICATED', message: 'Debes iniciar sesión' },
};

export interface RequireAuthDependencies {
  authService: AuthService;
  httpConfig: HttpConfig;
}

// Exige una sesión válida.
//  - Sin cookie: 401 sin consultar la base de datos.
//  - Cookie inválida (duplicada, malformada, no canónica) o sesión inexistente, caducada (30 días),
//    inactiva (7 días) o revocada: 401 y se ordena al navegador borrar la cookie. Para el cliente
//    todos esos casos son indistinguibles. La caducidad la decide PostgreSQL (authService).
//  - Un fallo de infraestructura NO es "no autenticado": se propaga (500 genérico) sin tocar la
//    cookie.
export const createRequireAuth =
  ({ authService, httpConfig }: RequireAuthDependencies): RequestHandler =>
  async (req, res, next) => {
    try {
      const cookie = httpConfig.sessionCookie;
      const reading = readSessionCookie(req.headers.cookie, cookie.name);

      if (reading.kind === 'absent') {
        res.status(401).json(unauthenticatedError);
        return;
      }
      if (reading.kind === 'invalid') {
        clearSessionCookie(res, cookie);
        res.status(401).json(unauthenticatedError);
        return;
      }

      const resolved = await authService.resolveSession(reading.sessionId);
      if (!resolved) {
        clearSessionCookie(res, cookie);
        res.status(401).json(unauthenticatedError);
        return;
      }

      res.locals.auth = {
        user: { id: resolved.user.id, email: resolved.user.email },
        csrfToken: resolved.csrfToken,
        expiresAt: resolved.expiresAt,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
