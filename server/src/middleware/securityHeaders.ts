import helmet from 'helmet';
import type { RequestHandler } from 'express';
import type { HttpConfig } from '../config/http.js';
import { isApiPath } from '../http/apiPath.js';

// Cabeceras de seguridad. Hay dos políticas de contenido (CSP), según lo que se responda:
//
//  - /api/**: respuestas JSON (y la imagen de la mascota). No cargan nada: `default-src 'none'` y
//    `frame-ancestors 'none'`.
//  - Todo lo demás: la aplicación web (client/dist) que sirve Express en el mismo origen. Política
//    mínima para esa aplicación concreta, sin `unsafe-inline` ni `unsafe-eval` en ninguna directiva.
//
// El resto de cabeceras (los valores por defecto de Helmet, que se prueban en los tests) y HSTS son
// idénticos en ambas. HSTS: solo si la web va por HTTPS (sobre HTTP los navegadores lo ignoran, y no
// conviene emitirlo en desarrollo). 180 días, sin includeSubDomains ni preload: ampliar el alcance es
// una decisión de despliegue (Fase 6).
//
// Política de la web, directiva a directiva (verificada en Chrome contra el build real):
//  - default-src 'self': todo lo no listado solo puede venir de este origen (también worker-src y
//    manifest-src, que heredan de él, para la PWA).
//  - script-src 'self': solo los módulos de /assets. index.html no tiene scripts en línea y el
//    bundle no usa eval ni new Function.
//  - style-src 'self': solo la hoja de estilos de /assets (Tailwind). Los `style={{…}}` de React
//    (barra de puntuación, encuadre de la foto) se aplican por CSSOM (`element.style.x = …`), que
//    CSP no restringe: no hace falta 'unsafe-inline' ni style-src-attr.
//  - font-src 'self': las fuentes Inter, que se sirven desde /assets.
//  - img-src 'self' blob:: logotipo y fotos de /api (mismo origen) y blob: para la vista previa del
//    recorte de fotos (URL.createObjectURL). Sin data:, el bundle no usa data URIs.
//  - connect-src 'self': solo fetch a la propia API.
//  - object-src 'none', frame-src 'none', frame-ancestors 'none': ni plugins, ni marcos propios, ni
//    que otros sitios incrusten la web.
//  - base-uri 'self' y form-action 'self': impiden cambiar la base de las URL relativas o enviar
//    formularios a otro sitio si alguna vez se inyectara HTML.
const API_CSP_DIRECTIVES = {
  defaultSrc: ["'none'"],
  frameAncestors: ["'none'"],
};

const WEB_CSP_DIRECTIVES = {
  defaultSrc: ["'self'"],
  baseUri: ["'self'"],
  connectSrc: ["'self'"],
  fontSrc: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
  frameSrc: ["'none'"],
  imgSrc: ["'self'", 'blob:'],
  objectSrc: ["'none'"],
  scriptSrc: ["'self'"],
  styleSrc: ["'self'"],
};

export const createSecurityHeaders = (config: HttpConfig): RequestHandler => {
  const strictTransportSecurity = config.sessionCookie.secure
    ? { maxAge: 15_552_000, includeSubDomains: false, preload: false }
    : false;

  const apiHeaders = helmet({
    contentSecurityPolicy: { useDefaults: false, directives: API_CSP_DIRECTIVES },
    strictTransportSecurity,
  });
  const webHeaders = helmet({
    contentSecurityPolicy: { useDefaults: false, directives: WEB_CSP_DIRECTIVES },
    strictTransportSecurity,
  });

  return (req, res, next) => {
    (isApiPath(req.path) ? apiHeaders : webHeaders)(req, res, next);
  };
};
