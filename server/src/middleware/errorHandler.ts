import type { ErrorRequestHandler, RequestHandler } from 'express';

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' } });
};

interface ClientErrorInfo {
  status: number;
  code: string;
  message: string;
}

// Errores del parser de cuerpos (body-parser/raw-body) que son culpa del cliente, identificados por
// su `type`. Solo estos se traducen a 4xx; el mensaje es propio, nunca el del error original.
const clientErrorsByType: Record<string, ClientErrorInfo> = {
  'entity.parse.failed': { status: 400, code: 'INVALID_JSON', message: 'JSON mal formado' },
  'entity.too.large': {
    status: 413,
    code: 'PAYLOAD_TOO_LARGE',
    message: 'El cuerpo de la petición supera el tamaño máximo permitido',
  },
  'request.aborted': { status: 400, code: 'BAD_REQUEST', message: 'Petición incompleta' },
  'request.size.invalid': { status: 400, code: 'BAD_REQUEST', message: 'Petición no válida' },
  'charset.unsupported': {
    status: 415,
    code: 'UNSUPPORTED_MEDIA_TYPE',
    message: 'Codificación de caracteres no soportada',
  },
  'encoding.unsupported': {
    status: 415,
    code: 'UNSUPPORTED_MEDIA_TYPE',
    message: 'Codificación del contenido no soportada',
  },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const getClientError = (error: unknown): ClientErrorInfo | undefined => {
  if (!isRecord(error) || typeof error.type !== 'string') return undefined;
  const info = Object.hasOwn(clientErrorsByType, error.type)
    ? clientErrorsByType[error.type]
    : undefined;
  if (!info) return undefined;

  // Se aprovecha el estado del propio error solo si es un 4xx válido.
  const status = error.status ?? error.statusCode;
  const isClientStatus = typeof status === 'number' && status >= 400 && status < 500;
  return { ...info, status: isClientStatus ? status : info.status };
};

// Respuesta genérica: el detalle se registra en el servidor, nunca se envía al cliente.
export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  const clientError = getClientError(error);
  if (clientError) {
    res
      .status(clientError.status)
      .json({ error: { code: clientError.code, message: clientError.message } });
    return;
  }

  console.error('Error no controlado:', error instanceof Error ? error.message : error);
  res
    .status(500)
    .json({ error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' } });
};
