import type { ApiErrorDetail } from '@dog-training/shared';
import type { Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';

// Convierte los problemas de Zod en detalles SEGUROS: la ruta del campo y un mensaje que nunca
// incluye el valor enviado.
//  - Campos desconocidos: mensaje fijo, sin nombrar la clave (la controla el cliente).
//  - Problemas del cuerpo entero (no es un objeto): mensaje fijo, porque el de Zod nombra el tipo
//    recibido.
//  - Problemas de un campo: el mensaje de los esquemas de @dog-training/shared, que son textos
//    propios y no interpolan el valor.
export const toSafeDetails = (issues: readonly z.core.$ZodIssue[]): ApiErrorDetail[] =>
  issues.map((issue) => {
    if (issue.code === 'unrecognized_keys') return { path: '', message: 'Campo no permitido' };
    const path = issue.path.map(String).join('.');
    if (path === '') return { path, message: 'El cuerpo debe ser un objeto JSON' };
    return { path, message: issue.message };
  });

// Valida req.body con el esquema y llama al manejador con los datos ya tipados y normalizados. Si no
// cumple, responde 400 VALIDATION_ERROR con `details` seguros y no llama al manejador.
export const withValidatedBody =
  <S extends z.ZodType>(
    schema: S,
    logger: SecurityLogger,
    handler: (body: z.output<S>, req: Request, res: Response) => Promise<void> | void,
  ): RequestHandler =>
  async (req, res) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      logger.log('validation_failed', { ...requestLogFields(req), status: 400 });
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Los datos enviados no son válidos',
          details: toSafeDetails(result.error.issues),
        },
      });
      return;
    }
    await handler(result.data, req, res);
  };
