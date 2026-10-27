import express, { type Express } from 'express';
import type { AuthService } from './auth/authService.js';
import type { HttpConfig } from './config/http.js';
import { createSecurityLogger, type SecurityLogger } from './logging/securityLog.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { noStore } from './middleware/noStore.js';
import { createOriginCheck } from './middleware/originCheck.js';
import { createSecurityHeaders } from './middleware/securityHeaders.js';
import { createAuthRouter } from './routes/auth.js';
import { createHealthRouter } from './routes/health.js';

export interface AppDependencies {
  checkDatabase: () => Promise<boolean>;
  // Servicio de autenticación y configuración HTTP: obligatorios, para que un servidor mal compuesto
  // no pueda arrancar sin las rutas de autenticación ni sin sus protecciones.
  authService: AuthService;
  httpConfig: HttpConfig;
  // Por defecto escribe en la consola (lista blanca de campos; ver logging/securityLog.ts).
  securityLogger?: SecurityLogger;
}

// No abre ningún puerto: permite probar la API con Supertest.
export const createApp = (deps: AppDependencies): Express => {
  const app = express();
  const logger = deps.securityLogger ?? createSecurityLogger();

  app.disable('x-powered-by');
  app.use(createSecurityHeaders(deps.httpConfig));

  // Las respuestas de autenticación (también los errores) no se guardan en cachés.
  app.use('/api/auth', noStore);
  // Origin exacto en las peticiones que cambian estado, ANTES de procesar ningún cuerpo.
  app.use('/api', createOriginCheck(deps.httpConfig, logger));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', createHealthRouter(deps.checkDatabase));
  app.use(
    '/api/auth',
    createAuthRouter({ authService: deps.authService, httpConfig: deps.httpConfig, logger }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};
