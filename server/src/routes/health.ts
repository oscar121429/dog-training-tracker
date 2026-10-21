import { Router } from 'express';
import type { HealthResponse } from '@dog-training/shared';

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

  return router;
};
