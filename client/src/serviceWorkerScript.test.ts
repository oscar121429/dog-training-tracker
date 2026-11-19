import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const SW_PATH = path.join(import.meta.dirname, '../public/sw.js');
const source = fs.readFileSync(SW_PATH, 'utf8');

// Sin comentarios (explican precisamente lo que el script NO hace).
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

// Ejecuta sw.js en un entorno aislado que imita el ámbito de un service worker. Cualquier acceso a las API
// que usarían una caché, el almacenamiento o la red (caches, fetch, indexedDB, localStorage…) lanza un error
// y queda anotado: así se demuestra que el script no las toca ni al cargarse ni en sus manejadores.
const loadServiceWorker = () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const forbiddenAccesses: string[] = [];
  const skipWaiting = vi.fn();
  const claim = vi.fn(async () => {});

  const scope = {
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      listeners.set(type, listener);
    },
    skipWaiting,
    clients: { claim },
  };

  const sandbox: Record<string, unknown> = { self: scope };
  for (const name of [
    'caches',
    'fetch',
    'indexedDB',
    'localStorage',
    'sessionStorage',
    'XMLHttpRequest',
    'importScripts',
    'Request',
    'Response',
    'Cache',
    'CacheStorage',
    'BroadcastChannel',
    'WebSocket',
    'EventSource',
  ]) {
    Object.defineProperty(sandbox, name, {
      get() {
        forbiddenAccesses.push(name);
        throw new Error(`El service worker no debe usar ${name}`);
      },
    });
  }

  vm.runInNewContext(source, sandbox, { filename: 'sw.js' });
  return { listeners, forbiddenAccesses, skipWaiting, claim };
};

describe('public/sw.js: service worker mínimo, sin caché ni interceptación', () => {
  it('solo registra los manejadores install y activate (no hay fetch, message, push ni sync)', () => {
    const { listeners } = loadServiceWorker();

    expect([...listeners.keys()].sort()).toEqual(['activate', 'install']);
    expect(listeners.has('fetch')).toBe(false);
  });

  it('install llama a skipWaiting para activar la versión nueva sin esperar', () => {
    const { listeners, skipWaiting } = loadServiceWorker();

    listeners.get('install')?.({});

    expect(skipWaiting).toHaveBeenCalledTimes(1);
  });

  it('activate toma el control de las páginas abiertas con clients.claim, dentro de waitUntil', async () => {
    const { listeners, claim } = loadServiceWorker();
    const waitUntil = vi.fn();

    listeners.get('activate')?.({ waitUntil });

    expect(claim).toHaveBeenCalledTimes(1);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(waitUntil.mock.calls[0]?.[0]).resolves.toBeUndefined();
  });

  it('no toca ninguna API de caché, almacenamiento ni red, ni al cargarse ni en sus manejadores', () => {
    const { listeners, forbiddenAccesses } = loadServiceWorker();

    listeners.get('install')?.({});
    listeners.get('activate')?.({ waitUntil: () => {} });

    expect(forbiddenAccesses).toEqual([]);
  });

  it('el código (sin comentarios) no menciona caché, red, almacenamiento ni respuestas', () => {
    expect(code).not.toMatch(
      /\bcaches?\b|\bfetch\b|respondWith|importScripts|indexedDB|localStorage|sessionStorage|XMLHttpRequest|\bRequest\b|\bResponse\b|postMessage|BroadcastChannel|WebSocket|\bsync\b|\bpush\b|\bmessage\b/i,
    );
  });

  it('es un script clásico: sin import, export ni código dinámico', () => {
    expect(code).not.toMatch(/\bimport\b|\bexport\b|\beval\b|new Function/);
  });

  it('es pequeño (no esconde lógica): menos de 25 líneas de código', () => {
    const lines = code.split('\n').filter((line) => line.trim() !== '');
    expect(lines.length).toBeLessThan(25);
  });
});
