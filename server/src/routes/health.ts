import { Router } from 'express';
import type { HealthResponse, LivenessResponse } from '@dog-training/shared';

// Dos comprobaciones con propósitos distintos (ambas públicas, sin sesión ni límites de peticiones):
//
//  - GET /api/health: ESTADO. Comprueba la aplicación y la base de datos; 503 si PostgreSQL no responde.
//    Es la que usa el cliente y la que sirve para monitorizar.
//  - GET /api/health/live: VIDA. Responde 200 mientras el proceso atienda peticiones y NO consulta la base
//    de datos ni ninguna otra dependencia. Es la que usa Render como comprobación de salud
//    (healthCheckPath): Render deja de enviar tráfico tras 15 s de fallos y REINICIA la instancia tras 60 s,
//    así que si dependiera de la base de datos, una caída de PostgreSQL provocaría un bucle de reinicios
//    de un servicio que está sano (y la web estática y las rutas que no usan la base de datos dejarían de
//    servirse).
export const createHealthRouter = (checkDatabase: () => Promise<boolean>): Router => {
  const router = Router();

  router.get('/', async (_req, res) => {
    const databaseUp = await checkDatabase();

    if (databaseUp) {
      const body: HealthResponse = { status: 'ok', database: 'up' };
      res.status(200).json(body);
      return;
    }

    const body: HealthResponse = {
      status: 'error',
      database: 'down',
      message: 'Servicio no disponible',
    };
    res.status(503).json(body);
  });

  // Sin `checkDatabase` a propósito: esta ruta no tiene ninguna dependencia que pueda fallar o colgarse.
  router.get('/live', (_req, res) => {
    const body: LivenessResponse = { status: 'ok' };
    // Cada comprobación debe llegar al proceso de verdad, nunca a una caché.
    res.set('Cache-Control', 'no-store');
    res.status(200).json(body);
  });

  return router;
};
