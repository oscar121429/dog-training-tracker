import fs from 'node:fs';
import path from 'node:path';
import express, { type RequestHandler, type Router } from 'express';
import { isApiPath } from '../http/apiPath.js';

// Sirve la web compilada (client/dist) desde la propia API, en el mismo origen. Se monta DESPUÉS de
// todas las rutas de /api y ANTES del manejador 404, de modo que nunca puede ocultar una ruta de la API.

export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const REVALIDATE_CACHE_CONTROL = 'no-cache';
export const STATIC_CACHE_CONTROL = 'public, max-age=86400';

// Archivos que deben revalidarse siempre: cambian en cada despliegue y no llevan hash en el nombre
// (si un service worker o un index.html antiguos quedaran cacheados, la web no se actualizaría).
const REVALIDATED_FILES = new Set(['index.html', 'sw.js', 'manifest.webmanifest']);

// Política de caché según la ruta relativa a client/dist. Todo lo de assets/ lo genera Vite con un
// hash del contenido en el nombre, así que puede cachearse sin caducidad. El resto de archivos
// públicos (iconos, favicons) no llevan hash: caché corta.
export const cacheControlFor = (relativePath: string): string => {
  const normalized = relativePath.split(path.sep).join('/');
  if (normalized.startsWith('assets/')) return IMMUTABLE_CACHE_CONTROL;
  if (REVALIDATED_FILES.has(normalized)) return REVALIDATE_CACHE_CONTROL;
  return STATIC_CACHE_CONTROL;
};

// Falla al crear la aplicación (no en la primera petición) si falta el build del cliente.
const assertClientBuild = (distDir: string): void => {
  const indexPath = path.join(distDir, 'index.html');
  const hasIndex = (() => {
    try {
      return fs.statSync(indexPath).isFile();
    } catch {
      return false;
    }
  })();
  if (!hasIndex) {
    throw new Error(
      `No se encontró el build del cliente (${indexPath}). Ejecuta "npm run build" antes de arrancar en producción.`,
    );
  }
};

// Devuelve index.html para las rutas de React Router (/login, /app/mascotas/…). Solo GET y HEAD. No
// responde a /api ni a nada que parezca un archivo (con extensión), esté bajo /assets/ o tenga un
// segmento oculto (/.env, /.git/config): un script o una hoja de estilos inexistentes (p. ej. tras un
// nuevo despliegue) deben dar 404, no HTML. Ninguna ruta de la web empieza un segmento por punto.
const spaFallback =
  (distDir: string): RequestHandler =>
  (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const requestPath = req.path;
    if (
      isApiPath(requestPath) ||
      requestPath.toLowerCase().startsWith('/assets/') ||
      path.posix.extname(requestPath) !== '' ||
      requestPath.split('/').some((segment) => segment.startsWith('.'))
    ) {
      next();
      return;
    }
    // Antes de sendFile, que solo escribe la cabecera cuando empieza a enviar el archivo.
    res.set('Cache-Control', REVALIDATE_CACHE_CONTROL);
    res.sendFile('index.html', { root: distDir, cacheControl: false }, (error) => {
      // Si el cliente cortó la conexión a mitad, ya no hay nada que responder.
      if (error && !res.headersSent) next(error);
    });
  };

export interface ClientAppOptions {
  // Carpeta del build del cliente (la que contiene index.html).
  distDir: string;
}

export const createClientApp = ({ distDir }: ClientAppOptions): Router => {
  const root = path.resolve(distDir);
  assertClientBuild(root);

  const router = express.Router();
  router.use(
    express.static(root, {
      // La raíz y las rutas de la web las resuelve el fallback, con sus propias cabeceras.
      index: false,
      redirect: false,
      dotfiles: 'ignore',
      fallthrough: true,
      cacheControl: false,
      setHeaders: (res, filePath) => {
        res.setHeader('Cache-Control', cacheControlFor(path.relative(root, filePath)));
      },
    }),
  );
  router.use(spaFallback(root));
  return router;
};
