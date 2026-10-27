import type { Response } from 'express';
import type { HttpConfig } from '../config/http.js';
import { SESSION_ABSOLUTE_LIFETIME_MS } from '../auth/sessionPolicy.js';
import { isValidSessionId } from '../auth/sessionTokens.js';

// Emite la cookie de sesión: HttpOnly, SameSite=Lax, Path=/, nunca Domain, y Secure cuando la web va
// por HTTPS (con el prefijo __Host- que decide HttpConfig). Contiene solo el identificador de sesión.
//
// Es persistente: Max-Age es el tiempo que queda hasta `expiresAt` (la caducidad absoluta que fijó
// PostgreSQL), con tope de 30 días. La cookie no prolonga ni reactiva nada: el servidor decide la
// validez (caducidad absoluta e inactividad) con el reloj de la base de datos en cada petición.
export const setSessionCookie = (
  res: Response,
  cookie: HttpConfig['sessionCookie'],
  session: { sessionId: string; expiresAt: Date },
  now: Date = new Date(),
): void => {
  // Nunca se escribe un valor que no sea un identificador válido (también evita inyectar atributos).
  if (!isValidSessionId(session.sessionId)) {
    throw new TypeError('Identificador de sesión no válido para la cookie');
  }
  const remainingMs = session.expiresAt.getTime() - now.getTime();
  // Una sesión ya caducada no se emite: una cookie con Max-Age <= 0 sería una orden de borrado.
  if (remainingMs <= 0) throw new Error('La sesión ya ha caducado: no se emite cookie');

  res.cookie(cookie.name, session.sessionId, {
    httpOnly: true,
    secure: cookie.secure,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.min(remainingMs, SESSION_ABSOLUTE_LIFETIME_MS),
  });
};

// Ordena al navegador borrar la cookie de sesión. Debe repetir los atributos con los que se creó
// (Path, Secure; el prefijo __Host- exige Secure y Path=/): con otros no se borraría. Express emite
// valor vacío y Expires en el pasado.
export const clearSessionCookie = (res: Response, cookie: HttpConfig['sessionCookie']): void => {
  res.clearCookie(cookie.name, {
    httpOnly: true,
    secure: cookie.secure,
    sameSite: 'lax',
    path: '/',
  });
};
