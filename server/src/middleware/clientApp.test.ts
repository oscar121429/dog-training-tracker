import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { testAppDeps } from '../testing/testApp.js';
import {
  IMMUTABLE_CACHE_CONTROL,
  REVALIDATE_CACHE_CONTROL,
  STATIC_CACHE_CONTROL,
  cacheControlFor,
} from './clientApp.js';

const INDEX_MARKER = '<div id="root">build-falso</div>';

let distDir: string;

// Build falso del cliente en una carpeta temporal: no se usa client/dist ni ninguna base de datos.
beforeAll(() => {
  distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dogapp-client-'));
  fs.mkdirSync(path.join(distDir, 'assets'));
  fs.mkdirSync(path.join(distDir, 'icons'));
  fs.writeFileSync(path.join(distDir, 'index.html'), `<!doctype html>${INDEX_MARKER}`);
  fs.writeFileSync(path.join(distDir, 'sw.js'), '// service worker');
  fs.writeFileSync(path.join(distDir, 'manifest.webmanifest'), '{"name":"x"}');
  fs.writeFileSync(path.join(distDir, 'favicon.ico'), 'ico');
  fs.writeFileSync(path.join(distDir, 'icons', 'icon-192.png'), 'png');
  fs.writeFileSync(path.join(distDir, 'assets', 'index-abc123.js'), 'console.log(1);');
  fs.writeFileSync(path.join(distDir, 'assets', 'index-abc123.css'), 'body{}');
  fs.writeFileSync(path.join(distDir, '.secreto'), 'no debe servirse');
});

afterAll(() => {
  fs.rmSync(distDir, { recursive: true, force: true });
});

const webApp = () => createApp(testAppDeps({ checkDatabase: vi.fn(), clientDistDir: distDir }));

describe('cacheControlFor', () => {
  it('assets con hash: caché inmutable de un año', () => {
    expect(cacheControlFor('assets/index-abc123.js')).toBe(IMMUTABLE_CACHE_CONTROL);
    expect(cacheControlFor(['assets', 'fuente.woff2'].join(path.sep))).toBe(
      IMMUTABLE_CACHE_CONTROL,
    );
  });

  it('index.html, sw.js y el manifest se revalidan siempre', () => {
    for (const file of ['index.html', 'sw.js', 'manifest.webmanifest']) {
      expect(cacheControlFor(file)).toBe(REVALIDATE_CACHE_CONTROL);
    }
  });

  it('el resto de archivos públicos (sin hash): caché corta', () => {
    for (const file of [
      'favicon.ico',
      'apple-touch-icon.png',
      path.join('icons', 'icon-192.png'),
    ]) {
      expect(cacheControlFor(file)).toBe(STATIC_CACHE_CONTROL);
    }
  });
});

describe('web servida por Express (clientDistDir)', () => {
  it('GET / devuelve index.html sin caché', async () => {
    const response = await request(webApp()).get('/');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/text\/html/);
    expect(response.text).toContain(INDEX_MARKER);
    expect(response.headers['cache-control']).toBe(REVALIDATE_CACHE_CONTROL);
  });

  it.each(['/login', '/register', '/verify-email', '/app', '/app/mascotas/abc-123/plan'])(
    'la ruta de React Router %s recibe index.html',
    async (route) => {
      const response = await request(webApp()).get(route);

      expect(response.status).toBe(200);
      expect(response.text).toContain(INDEX_MARKER);
      expect(response.headers['cache-control']).toBe(REVALIDATE_CACHE_CONTROL);
    },
  );

  it('conserva la consulta y las barras finales sin redirigir', async () => {
    const withQuery = await request(webApp()).get('/app/historial/nueva?mascota=1');
    const trailing = await request(webApp()).get('/app/mascotas/');

    expect(withQuery.status).toBe(200);
    expect(withQuery.text).toContain(INDEX_MARKER);
    expect(trailing.status).toBe(200);
    expect(trailing.text).toContain(INDEX_MARKER);
  });

  it('HEAD / responde 200 sin cuerpo', async () => {
    const response = await request(webApp()).head('/');

    expect(response.status).toBe(200);
    expect(response.text ?? '').toBe('');
    expect(response.headers['cache-control']).toBe(REVALIDATE_CACHE_CONTROL);
  });

  it('cabeceras de caché de cada tipo de archivo', async () => {
    const app = webApp();
    const expected: [string, string][] = [
      ['/index.html', REVALIDATE_CACHE_CONTROL],
      ['/sw.js', REVALIDATE_CACHE_CONTROL],
      ['/manifest.webmanifest', REVALIDATE_CACHE_CONTROL],
      ['/assets/index-abc123.js', IMMUTABLE_CACHE_CONTROL],
      ['/assets/index-abc123.css', IMMUTABLE_CACHE_CONTROL],
      ['/favicon.ico', STATIC_CACHE_CONTROL],
      ['/icons/icon-192.png', STATIC_CACHE_CONTROL],
    ];

    for (const [url, cacheControl] of expected) {
      const response = await request(app).get(url);
      expect(response.status, url).toBe(200);
      expect(response.headers['cache-control'], url).toBe(cacheControl);
    }
  });

  it('los archivos estáticos llevan ETag y se revalidan con 304', async () => {
    const app = webApp();
    const first = await request(app).get('/sw.js');
    const etag = first.headers.etag;
    expect(etag).toBeTruthy();

    const second = await request(app).get('/sw.js').set('If-None-Match', etag!);

    expect(second.status).toBe(304);
  });

  it('un archivo inexistente (con extensión o bajo /assets/) da 404 JSON, nunca HTML', async () => {
    const app = webApp();

    for (const url of ['/assets/no-existe-zzz.js', '/assets/sin-extension', '/no-existe.png']) {
      const response = await request(app).get(url);
      expect(response.status, url).toBe(404);
      expect(response.headers['content-type'], url).toMatch(/application\/json/);
      expect(response.text, url).not.toContain(INDEX_MARKER);
      expect(response.body).toEqual({
        error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
      });
    }
  });

  it('las rutas /api/* desconocidas siguen dando 404 JSON, también con otras mayúsculas', async () => {
    const app = webApp();

    for (const url of ['/api', '/api/', '/api/no-existe', '/API/no-existe', '/Api/x/y/zzz']) {
      const response = await request(app).get(url);
      expect(response.status, url).toBe(404);
      expect(response.headers['content-type'], url).toMatch(/application\/json/);
      expect(response.text, url).not.toContain(INDEX_MARKER);
    }

    // Una ruta real con otras mayúsculas sigue yendo a la API (401 sin sesión), nunca a la web.
    const protectedRoute = await request(app).get('/Api/pets');
    expect(protectedRoute.status).toBe(401);
    expect(protectedRoute.text).not.toContain(INDEX_MARKER);
  });

  it('las rutas reales de la API no quedan ocultas por la web', async () => {
    const checkDatabase = vi.fn().mockResolvedValue(true);
    const app = createApp(testAppDeps({ checkDatabase, clientDistDir: distDir }));

    const health = await request(app).get('/api/health');
    const protectedRoute = await request(app).get('/api/pets');

    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok', database: 'up' });
    expect(checkDatabase).toHaveBeenCalledTimes(1);
    expect(protectedRoute.status).toBe(401);
    expect(protectedRoute.headers['content-type']).toMatch(/application\/json/);
    expect(protectedRoute.headers['cache-control']).toBe('no-store');
  });

  it('la web no recibe las cabeceras de caché privada de la API', async () => {
    const response = await request(webApp()).get('/login');

    expect(response.headers['cache-control']).not.toMatch(/no-store/);
  });

  it('los métodos que cambian estado fuera de /api no se atienden (404 JSON)', async () => {
    const app = webApp();

    for (const method of ['post', 'put', 'delete'] as const) {
      const response = await request(app)[method]('/login');
      expect(response.status, method).toBe(404);
      expect(response.headers['content-type'], method).toMatch(/application\/json/);
    }
  });

  it('no sirve archivos ocultos ni sale de la carpeta del build', async () => {
    const app = webApp();

    const hidden = await request(app).get('/.secreto');
    const traversal = await request(app).get('/%2e%2e/%2e%2e/package.json');
    const encodedSlash = await request(app).get('/..%2f..%2fpackage.json');

    // Los segmentos ocultos no son rutas de la web: 404 JSON, no la página de la aplicación.
    for (const url of ['/.secreto', '/.env', '/.git/config', '/app/.oculto']) {
      const response = await request(app).get(url);
      expect(response.status, url).toBe(404);
      expect(response.text, url).not.toContain(INDEX_MARKER);
    }
    expect(hidden.status).toBe(404);
    expect(hidden.text).not.toContain('no debe servirse');
    expect(traversal.status).toBe(404);
    expect(encodedSlash.status).toBe(404);
  });

  it('una ruta mal codificada no provoca un error 5xx', async () => {
    const response = await request(webApp()).get('/%E0%A4%A');

    expect(response.status).toBeLessThan(500);
  });

  it('mantiene las cabeceras de seguridad globales', async () => {
    const response = await request(webApp()).get('/');

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('la web lleva la CSP de la aplicación y la API conserva la suya (JSON, sin cargar nada)', async () => {
    const app = webApp();

    const page = await request(app).get('/app/mascotas');
    const asset = await request(app).get('/assets/index-abc123.js');
    const api = await request(app).get('/api/pets');
    const missingApi = await request(app).get('/api/no-existe');

    expect(page.headers['content-security-policy']).toMatch(/^default-src 'self';/);
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
    expect(asset.headers['content-security-policy']).toMatch(/^default-src 'self';/);
    expect(api.headers['content-security-policy']).toBe(
      "default-src 'none';frame-ancestors 'none'",
    );
    expect(missingApi.headers['content-security-policy']).toBe(
      "default-src 'none';frame-ancestors 'none'",
    );
  });
});

describe('sin clientDistDir (desarrollo y pruebas)', () => {
  it('la API no sirve la web: GET / es el 404 JSON de siempre', async () => {
    const app = createApp(testAppDeps({ checkDatabase: vi.fn() }));

    const response = await request(app).get('/');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
    });
  });
});

describe('arranque con build del cliente', () => {
  it('createApp falla si la carpeta no contiene index.html', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'dogapp-vacio-'));
    try {
      expect(() =>
        createApp(testAppDeps({ checkDatabase: vi.fn(), clientDistDir: empty })),
      ).toThrow(/build del cliente/);
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  it('createApp falla si la carpeta no existe', () => {
    const missing = path.join(os.tmpdir(), 'dogapp-no-existe-zzz');

    expect(() =>
      createApp(testAppDeps({ checkDatabase: vi.fn(), clientDistDir: missing })),
    ).toThrow(/build del cliente/);
  });
});
