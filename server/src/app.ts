import express, { type Express } from 'express';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createHealthRouter } from './routes/health.js';

export interface AppDependencies {
  checkDatabase: () => Promise<boolean>;
}

// No abre ningún puerto: permite probar la API con Supertest.
export const createApp = (deps: AppDependencies): Express => {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', createHealthRouter(deps.checkDatabase));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};
