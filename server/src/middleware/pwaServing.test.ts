import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { testAppDeps } from '../testing/testApp.js';

// Sirve los archivos REALES de la PWA (client/public: manifest, service worker e iconos) con la
// aplicación real (createApp), junto a un index.html de prueba, sin necesidad de compilar el cliente.
const publicDir = path.resolve(import.meta.dirname, '../../../client/public');
let distDir: string;

beforeAll(() => {
  distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dogapp-pwa-'));
  fs.cpSync(publicDir, distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><div id="root"></div>');
});

afterAll(() => {
  fs.rmSync(distDir, { recursive: true, force: true });
});

const app = () => createApp(testAppDeps({ checkDatabase: vi.fn(), clientDistDir: distDir }));

describe('la PWA se sirve correctamente desde Express', () => {
  it('manifest.webmanifest: tipo de contenido de manifest, se revalida siempre y es el archivo real', async () => {
    const response = await request(app()).get('/manifest.webmanifest');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/^application\/manifest\+json/);
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(response.body).toEqual(
      JSON.parse(fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8')),
    );
  });

  it('sw.js: JavaScript, se revalida siempre (nunca inmutable) y es el archivo real, byte a byte', async () => {
    const response = await request(app()).get('/sw.js').buffer(true);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/javascript/);
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(response.headers['cache-control']).not.toMatch(/immutable|max-age/);
    expect(Buffer.from(response.text).equals(fs.readFileSync(path.join(publicDir, 'sw.js')))).toBe(
      true,
    );
  });

  it('el service worker y el manifest no llevan cookies ni cabeceras de sesión', async () => {
    for (const url of ['/sw.js', '/manifest.webmanifest']) {
      const response = await request(app()).get(url);
      expect(response.headers['set-cookie'], url).toBeUndefined();
    }
  });

  it.each(['icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png'])(
    'icons/%s: PNG, caché de un día y los mismos bytes que el archivo',
    async (name) => {
      const response = await request(app())
        .get(`/icons/${name}`)
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => callback(null, Buffer.concat(chunks)));
        });

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toBe('image/png');
      expect(response.headers['cache-control']).toBe('public, max-age=86400');
      expect(
        (response.body as Buffer).equals(fs.readFileSync(path.join(publicDir, 'icons', name))),
      ).toBe(true);
    },
  );

  it('todos los iconos del manifest se sirven (ninguno da 404)', async () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8'),
    ) as { icons: { src: string }[] };

    for (const icon of manifest.icons) {
      const response = await request(app()).get(icon.src);
      expect(response.status, icon.src).toBe(200);
    }
  });

  it('la CSP de la web cubre el service worker y el manifest sin ampliarse (worker-src y manifest-src heredan de default-src)', async () => {
    const response = await request(app()).get('/sw.js');
    const csp = response.headers['content-security-policy'];

    expect(csp).toContain("default-src 'self'");
    expect(csp).not.toMatch(/worker-src|manifest-src|unsafe-|data:|\*/);
  });

  it('un archivo de la PWA inexistente da 404 JSON, nunca la página de la aplicación', async () => {
    const response = await request(app()).get('/icons/no-existe.png');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
  });

  it('el service worker solo se sirve por GET/HEAD (no hay ninguna ruta que lo reciba por POST)', async () => {
    const response = await request(app()).post('/sw.js');

    expect(response.status).toBe(404);
  });
});
