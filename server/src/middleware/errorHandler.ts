import type { ErrorRequestHandler, RequestHandler } from 'express';

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' } });
};

// Respuesta genérica: el detalle se registra en el servidor, nunca se envía al cliente.
export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  console.error('Error no controlado:', error instanceof Error ? error.message : error);
  res
    .status(500)
    .json({ error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' } });
};
