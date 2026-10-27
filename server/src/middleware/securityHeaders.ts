import helmet from 'helmet';
import type { RequestHandler } from 'express';
import type { HttpConfig } from '../config/http.js';

// Cabeceras de seguridad para una API que solo responde JSON (el cliente React lo sirve Vite, no esta
// API; si algún día Express sirviera la web haría falta otra política para esas rutas).
//
// Opciones propias (el resto son los valores por defecto de Helmet, que se prueban en los tests):
//  - CSP: una API JSON no necesita cargar nada. `default-src 'none'` y `frame-ancestors 'none'`
//    sustituyen a la CSP por defecto de Helmet (que permite recursos propios y estilos en línea).
//  - HSTS: solo si la web va por HTTPS (sobre HTTP los navegadores lo ignoran, y no conviene
//    emitirlo en desarrollo). 180 días, sin includeSubDomains ni preload: ampliar el alcance es una
//    decisión de despliegue (Fase 6).
export const createSecurityHeaders = (config: HttpConfig): RequestHandler =>
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    strictTransportSecurity: config.sessionCookie.secure
      ? { maxAge: 15_552_000, includeSubDomains: false, preload: false }
      : false,
  });
