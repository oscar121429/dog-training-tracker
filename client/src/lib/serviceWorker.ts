// Registro del service worker (public/sw.js), que solo existe para que la aplicación sea instalable. No
// guarda nada en caché ni intercepta peticiones (ver el propio sw.js).

export const SERVICE_WORKER_URL = '/sw.js';

export interface RegisterServiceWorkerOptions {
  // Solo se registra en el build de producción (main.tsx pasa `import.meta.env.PROD`): en desarrollo un
  // service worker registrado se quedaría en el navegador y estorbaría con Vite.
  enabled: boolean;
  // `navigator.serviceWorker`; no existe en navegadores sin soporte ni fuera de contextos seguros.
  container: Pick<ServiceWorkerContainer, 'register'> | undefined;
}

// Devuelve true si se pidió el registro y el navegador lo aceptó. Nunca lanza: que no se pueda registrar
// (navegador sin soporte, modo privado, política…) no debe afectar a la aplicación.
export const registerServiceWorker = async ({
  enabled,
  container,
}: RegisterServiceWorkerOptions): Promise<boolean> => {
  if (!enabled || container === undefined) return false;
  try {
    // `updateViaCache: 'none'`: el navegador comprueba siempre si sw.js ha cambiado, sin usar la caché HTTP.
    await container.register(SERVICE_WORKER_URL, { scope: '/', updateViaCache: 'none' });
    return true;
  } catch {
    console.warn('No se pudo registrar el service worker: la aplicación funciona igual.');
    return false;
  }
};
