// Ejecución de tareas en segundo plano con seguimiento, para poder esperar a que terminen (apagado
// ordenado del servidor y pruebas).
//
// Se usa en el reenvío de la verificación: la respuesta HTTP es siempre la misma y se envía ANTES de
// consultar si el correo existe, de modo que el tiempo de respuesta no revela si hay una cuenta.
// Una tarea nunca puede producir un rechazo de promesa sin capturar (terminaría el proceso): sus
// errores (también los síncronos) se entregan a `onError`, que a su vez está protegido.

export interface BackgroundTasks {
  // Lanza la tarea sin esperarla. Nunca lanza.
  run(task: () => Promise<void>): void;
  // Espera a todas las tareas en curso (también a las que se lancen mientras tanto).
  drain(): Promise<void>;
  // Número de tareas en curso (para pruebas).
  readonly pending: number;
}

export const createBackgroundTasks = (onError: (error: unknown) => void): BackgroundTasks => {
  const running = new Set<Promise<void>>();

  const safeOnError = (error: unknown): void => {
    try {
      onError(error);
    } catch {
      // Un fallo al registrar un error no debe afectar al proceso.
    }
  };

  return {
    run(task) {
      const handle: { promise?: Promise<void> } = {};
      handle.promise = (async () => {
        // Cede el control antes de ejecutar la tarea: así la promesa ya está registrada cuando
        // termina, aunque la tarea falle de forma síncrona.
        await Promise.resolve();
        try {
          await task();
        } catch (error) {
          safeOnError(error);
        } finally {
          if (handle.promise) running.delete(handle.promise);
        }
      })();
      running.add(handle.promise);
    },

    async drain() {
      while (running.size > 0) {
        await Promise.all([...running]);
      }
    },

    get pending() {
      return running.size;
    },
  };
};
