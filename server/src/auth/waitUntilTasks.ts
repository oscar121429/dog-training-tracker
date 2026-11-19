import { waitUntil as vercelWaitUntil } from '@vercel/functions';
import { createBackgroundTasks, type BackgroundTasks } from './backgroundTasks.js';

// Tareas en segundo plano para Vercel Functions.
//
// En un entorno serverless la función puede congelarse en cuanto se envía la respuesta: el trabajo
// pendiente (p. ej. el reenvío del correo de verificación, que responde ANTES de consultar si la cuenta
// existe) podría no llegar a ejecutarse. `waitUntil` (de @vercel/functions) pide a la plataforma que
// mantenga viva la invocación hasta que termine la promesa que se le pasa, dentro de su duración máxima.
//
// Se apoya en createBackgroundTasks, que ya garantiza que una tarea nunca produce un rechazo de promesa
// sin capturar y que sus errores (también los síncronos) van a `onError`. Aquí solo se añade el aviso a
// la plataforma. Fuera de Vercel (local, pruebas, un servidor tradicional) `waitUntil` no hace nada: la
// tarea se ejecuta igualmente, sin que nadie la espere (el apagado ordenado usa drain()).

export type WaitUntil = (promise: Promise<unknown>) => void | undefined;

export const createWaitUntilBackgroundTasks = (
  onError: (error: unknown) => void,
  waitUntil: WaitUntil = vercelWaitUntil,
): BackgroundTasks => {
  const inner = createBackgroundTasks(onError);

  const safeOnError = (error: unknown): void => {
    try {
      onError(error);
    } catch {
      // Un fallo al registrar un error no debe afectar a la petición.
    }
  };

  return {
    run(task) {
      inner.run(task);
      try {
        // drain() no rechaza nunca: las tareas capturan sus errores. Espera también a las demás tareas
        // en curso, lo que solo alarga la invocación mientras haya trabajo pendiente.
        waitUntil(inner.drain());
      } catch (error) {
        // Sin contexto de la plataforma o con una versión incompatible: la tarea ya está en marcha;
        // solo se pierde la garantía de que la plataforma la espere. Nunca debe romper la petición.
        safeOnError(error);
      }
    },

    drain: () => inner.drain(),

    get pending() {
      return inner.pending;
    },
  };
};
