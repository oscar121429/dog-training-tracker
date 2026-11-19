import { afterEach, describe, expect, it, vi } from 'vitest';
import { SERVICE_WORKER_URL, registerServiceWorker } from './serviceWorker';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('registerServiceWorker', () => {
  it('desactivado (desarrollo y pruebas): no registra nada', async () => {
    const register = vi.fn();

    const result = await registerServiceWorker({ enabled: false, container: { register } });

    expect(result).toBe(false);
    expect(register).not.toHaveBeenCalled();
  });

  it('sin soporte del navegador (container no existe): no hace nada y no falla', async () => {
    await expect(registerServiceWorker({ enabled: true, container: undefined })).resolves.toBe(
      false,
    );
  });

  it('en producción registra /sw.js con alcance «/» y sin usar la caché HTTP', async () => {
    const register = vi.fn(async () => ({}) as ServiceWorkerRegistration);

    const result = await registerServiceWorker({ enabled: true, container: { register } });

    expect(result).toBe(true);
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' });
    expect(SERVICE_WORKER_URL).toBe('/sw.js');
  });

  it('si el navegador rechaza el registro, no lanza y avisa sin detalles', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const register = vi.fn(async () => {
      throw new Error('SecurityError: detalle interno');
    });

    const result = await registerServiceWorker({ enabled: true, container: { register } });

    expect(result).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('detalle interno');
  });

  it('registra una sola vez por llamada', async () => {
    const register = vi.fn(async () => ({}) as ServiceWorkerRegistration);

    await registerServiceWorker({ enabled: true, container: { register } });

    expect(register).toHaveBeenCalledTimes(1);
  });
});
