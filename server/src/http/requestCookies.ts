import { isValidSessionId } from '../auth/sessionTokens.js';

// Resultado de leer la cookie de sesión de una petición:
//  - absent:  no viene ninguna cookie con el nombre esperado.
//  - invalid: viene, pero no es utilizable (duplicada, malformada o no canónica). El cliente envió
//             algo que no podemos aceptar; el middleware puede ordenar al navegador que la borre.
//  - present: viene exactamente una, con un identificador de sesión canónico.
export type SessionCookieReading =
  { kind: 'absent' } | { kind: 'invalid' } | { kind: 'present'; sessionId: string };

// Lector ESTRICTO de la cabecera Cookie, solo para la cookie de sesión (sin dependencias).
//
//  - Solo cuenta el nombre exacto (sensible a mayúsculas) que corresponde al entorno actual
//    (dogapp_sid en desarrollo, __Host-dogapp_sid con https). La cookie del otro entorno se ignora,
//    igual que nombres parecidos (xdogapp_sid, dogapp_sid2, "dogapp_sid ").
//  - Dos o más cookies con ese nombre (aunque tengan el mismo valor) se tratan como inválidas y no se
//    elige ninguna: es la señal típica de "cookie tossing" desde un subdominio o una ruta distinta.
//  - El valor debe ser un identificador de sesión canónico (43 caracteres base64url de 32 bytes). Se
//    rechazan comillas, codificación porcentual, espacios y cualquier otra cosa.
export const readSessionCookie = (
  cookieHeader: string | undefined,
  cookieName: string,
): SessionCookieReading => {
  if (cookieHeader === undefined || cookieHeader === '') return { kind: 'absent' };

  const values: string[] = [];
  for (const pair of cookieHeader.split(';')) {
    // Los navegadores separan los pares con "; ": solo se admite espacio/tabulador al principio.
    const trimmed = pair.replace(/^[ \t]+/, '');
    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;
    if (trimmed.slice(0, separator) !== cookieName) continue;
    values.push(trimmed.slice(separator + 1));
  }

  if (values.length === 0) return { kind: 'absent' };
  const [value] = values;
  if (values.length > 1 || !isValidSessionId(value)) return { kind: 'invalid' };
  return { kind: 'present', sessionId: value };
};
