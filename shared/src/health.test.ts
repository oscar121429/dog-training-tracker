import { describe, expect, it } from 'vitest';
import { healthResponseSchema, livenessResponseSchema } from './health.js';

describe('livenessResponseSchema (GET /api/health/live)', () => {
  it('acepta exactamente { status: "ok" }', () => {
    expect(livenessResponseSchema.parse({ status: 'ok' })).toEqual({ status: 'ok' });
  });

  it.each([
    ['sin status', {}],
    ['status de error', { status: 'error' }],
    ['status distinto', { status: 'alive' }],
    ['con el campo database (eso es /api/health)', { status: 'ok', database: 'up' }],
    ['con campos extra', { status: 'ok', uptime: 123 }],
    ['con un mensaje', { status: 'ok', message: 'x' }],
  ])('rechaza %s', (_label, value) => {
    expect(livenessResponseSchema.safeParse(value).success).toBe(false);
  });
});

describe('healthResponseSchema (GET /api/health): contrato sin cambios', () => {
  it('acepta el estado correcto y el de base de datos caída', () => {
    expect(healthResponseSchema.parse({ status: 'ok', database: 'up' })).toEqual({
      status: 'ok',
      database: 'up',
    });
    expect(
      healthResponseSchema.parse({
        status: 'error',
        database: 'down',
        message: 'Servicio no disponible',
      }),
    ).toEqual({ status: 'error', database: 'down', message: 'Servicio no disponible' });
  });

  it('exige el campo database (la respuesta de vida no es una respuesta de estado)', () => {
    expect(healthResponseSchema.safeParse({ status: 'ok' }).success).toBe(false);
  });
});
