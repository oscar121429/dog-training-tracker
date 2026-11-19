import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';
import { createOpportunisticPurge } from './auth/opportunisticPurge.js';
import { createWaitUntilBackgroundTasks, type WaitUntil } from './auth/waitUntilTasks.js';
import { composeApp } from './compose.js';
import { loadEnv } from './config/env.js';
import { createPool } from './db/pool.js';
import { createSecurityLogger, errorCodeOf } from './logging/securityLog.js';
import { createPurgeExpiredState } from './maintenance/purgeExpiredState.js';

// Punto de entrada de la función de Vercel (api/index.mjs lo reexporta).
//
// Diferencias con server.ts (servidor de larga duración): no abre ningún puerto, no lee ningún .env (las
// variables vienen del entorno de Vercel), no arranca temporizadores (la limpieza se dispara tras un login,
// con waitUntil) y no sirve la web (la sirve el CDN: ver vercel.json). La composición de la aplicación es la
// misma (compose.ts).
//
// ESTADO ENTRE INVOCACIONES. Una instancia atiende varias peticiones, y lo único que se comparte entre ellas
// es lo creado UNA vez al arrancar: la aplicación de Express (sin estado por petición: el contexto de cada
// petición vive en `res.locals`), el pool de PostgreSQL y el limitador de la limpieza oportunista (por
// instancia, a propósito). No se guarda nada de ninguna petición en el módulo.

// Conexiones por instancia: en serverless cada instancia tiene su propio pool, así que son pocas (con el
// pooler de Neon por delante).
export const DEFAULT_SERVERLESS_POOL_MAX = 5;

export interface VercelRuntimeDeps {
  env?: NodeJS.ProcessEnv;
  waitUntil?: WaitUntil;
  // Solo para pruebas.
  createPool?: typeof createPool;
  composeApp?: typeof composeApp;
}

// Construye la aplicación: valida el entorno, abre el pool y compone todo. Si algo falla, cierra el pool y
// relanza el error (el manejador no recuerda el fallo y lo reintenta en la siguiente petición).
export const initVercelApp = async (deps: VercelRuntimeDeps = {}): Promise<Express> => {
  // loadEnv lanza un error que nombra variables y motivos, nunca sus valores.
  const env = loadEnv(deps.env ?? process.env);
  const pool = (deps.createPool ?? createPool)(env.DATABASE_URL, {
    max: env.DATABASE_POOL_MAX ?? DEFAULT_SERVERLESS_POOL_MAX,
  });
  try {
    const securityLogger = createSecurityLogger();
    // Reenvío de verificación y limpieza: la plataforma mantiene viva la invocación hasta que terminan. Un
    // fallo de una tarea se registra solo con su código (nunca el mensaje).
    const background = createWaitUntilBackgroundTasks(
      (error) =>
        securityLogger.log('verification_resend_failed', { errorCode: errorCodeOf(error) }),
      deps.waitUntil,
    );
    const purge = createOpportunisticPurge({
      purge: createPurgeExpiredState(pool),
      background,
      logger: securityLogger,
    });
    const { app } = await (deps.composeApp ?? composeApp)({
      env,
      pool,
      securityLogger,
      background,
      onLoginSucceeded: () => purge.trigger(),
    });
    return app;
  } catch (error) {
    try {
      await pool.end();
    } catch {
      // Cerrar un pool que ni llegó a usarse no debe tapar el error original.
    }
    throw error;
  }
};

type AppHandler = (req: IncomingMessage, res: ServerResponse) => void;
type NodeHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

const INIT_FAILED_BODY = JSON.stringify({
  error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
});

// Manejador con inicialización perezosa y memoizada: la aplicación se construye en la primera petición y
// todas las simultáneas esperan a esa misma construcción (nunca se inicializa dos veces). Si falla, la
// petición recibe un 500 genérico (el detalle solo va al log del servidor) y el fallo NO se memoiza: la
// siguiente petición lo reintenta (p. ej. tras corregir una variable de entorno y volver a desplegar).
export const createLazyHandler = (init: () => Promise<AppHandler>): NodeHandler => {
  let pending: Promise<AppHandler> | undefined;

  const load = async (): Promise<AppHandler> => {
    // Garantiza que el `catch` se ejecute siempre después de que `pending` quede asignada.
    await null;
    try {
      return await init();
    } catch (error) {
      pending = undefined;
      throw error;
    }
  };

  return async (req, res) => {
    let app: AppHandler;
    try {
      pending ??= load();
      app = await pending;
    } catch (error) {
      console.error(
        'Fallo al iniciar la aplicación:',
        error instanceof Error ? error.message : 'error desconocido',
      );
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
      }
      res.end(INIT_FAILED_BODY);
      return;
    }
    // Express gestiona sus propios errores y respuestas: no hace falta esperar.
    app(req, res);
  };
};

export const handler: NodeHandler = createLazyHandler(() => initVercelApp());
