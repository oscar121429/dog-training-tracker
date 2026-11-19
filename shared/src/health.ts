import { z } from 'zod';

// Estado de la aplicación y de la base de datos (GET /api/health).
export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'error']),
  database: z.enum(['up', 'down']),
  message: z.string().optional(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

// Comprobación de VIDA (GET /api/health/live): el proceso responde. No dice nada de la base de datos ni de
// ninguna otra dependencia, y no admite más campos (no debe filtrar información).
export const livenessResponseSchema = z.strictObject({
  status: z.literal('ok'),
});

export type LivenessResponse = z.infer<typeof livenessResponseSchema>;
