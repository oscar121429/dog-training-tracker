import type { RequestHandler } from 'express';

// Las respuestas de autenticación llevan cookies y el token CSRF: no deben guardarse en cachés.
export const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};
