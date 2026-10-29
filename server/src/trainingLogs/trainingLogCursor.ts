import { isRealCalendarDate } from '@dog-training/shared';
import { z } from 'zod';

// Cursor de paginación del historial: la posición de la última fila devuelta en el orden
// (trained_on DESC, created_at DESC, id DESC). Es opaco para el cliente (JSON en base64url) y se
// valida estrictamente al recibirlo: un cursor manipulado se rechaza (400), nunca llega al SQL sin
// validar. created_at lleva microsegundos (como en PostgreSQL), porque un Date de JavaScript los
// perdería y la comparación omitiría o repetiría filas.

export interface TrainingLogCursor {
  trainedOn: string;
  createdAt: string;
  id: string;
}

const MICRO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

const cursorPayloadSchema = z.strictObject({
  d: z.string().refine(isRealCalendarDate),
  c: z.string().regex(MICRO_TIMESTAMP),
  i: z.uuid(),
});

export const encodeTrainingLogCursor = (cursor: TrainingLogCursor): string =>
  Buffer.from(
    JSON.stringify({ d: cursor.trainedOn, c: cursor.createdAt, i: cursor.id }),
    'utf8',
  ).toString('base64url');

// null si el texto no es un cursor válido.
export const decodeTrainingLogCursor = (value: string): TrainingLogCursor | null => {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
    const parsed = cursorPayloadSchema.safeParse(
      JSON.parse(Buffer.from(value, 'base64url').toString('utf8')),
    );
    if (!parsed.success) return null;
    return { trainedOn: parsed.data.d, createdAt: parsed.data.c, id: parsed.data.i };
  } catch {
    return null;
  }
};
