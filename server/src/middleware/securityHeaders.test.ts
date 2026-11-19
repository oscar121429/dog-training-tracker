import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildHttpConfig } from '../config/http.js';
import { noStore } from './noStore.js';
import { createSecurityHeaders } from './securityHeaders.js';

const API_CSP = "default-src 'none';frame-ancestors 'none'";
const WEB_CSP =
  "default-src 'self';base-uri 'self';connect-src 'self';font-src 'self';form-action 'self';" +
  "frame-ancestors 'none';frame-src 'none';img-src 'self' blob:;object-src 'none';" +
  "script-src 'self';style-src 'self'";

const appFor = (origin: string) => {
  const app = express();
  app.disable('x-powered-by');
  app.use(createSecurityHeaders(buildHttpConfig({ APP_ORIGIN: origin })));
  // Una ruta de la API y una de la web: la política depende de la ruta.
  app.get('/api/x', (_req, res) => {
    res.json({ ok: true });
  });
  app.get('/x', (_req, res) => {
    res.json({ ok: true });
  });
  // Cualquier otra ruta responde algo: el 404 por defecto de Express (finalhandler) escribe su propia
  // CSP y taparía la que se está probando. La aplicación real usa notFoundHandler, que no la toca.
  app.use((_req, res) => {
    res.json({ ok: true });
  });
  return app;
};

const parseCsp = (policy: string): Map<string, string[]> =>
  new Map(
    policy.split(';').map((directive) => {
      const [name = '', ...values] = directive.trim().split(/\s+/);
      return [name, values] as const;
    }),
  );

describe('createSecurityHeaders: CSP de la API', () => {
  it('CSP propia de una API JSON: nada cargable y sin marcos', async () => {
    const response = await request(appFor('http://localhost:5173')).get('/api/x');
    expect(response.headers['content-security-policy']).toBe(API_CSP);
  });

  it.each(['/api', '/api/', '/API/x', '/Api/pets/abc/photo'])(
    '%s recibe la política de la API, también con otras mayúsculas',
    async (url) => {
      const response = await request(appFor('http://localhost:5173')).get(url);
      expect(response.headers['content-security-policy']).toBe(API_CSP);
    },
  );
});

describe('createSecurityHeaders: CSP de la web', () => {
  it('las rutas que no son de la API reciben la política de la aplicación web', async () => {
    const app = appFor('http://localhost:5173');
    for (const url of ['/x', '/', '/login', '/app/mascotas/abc/plan', '/assets/index-abc.js']) {
      const response = await request(app).get(url);
      expect(response.headers['content-security-policy'], url).toBe(WEB_CSP);
    }
  });

  it('una ruta que solo empieza por "api" (/apis, /apix) no es la API', async () => {
    const app = appFor('http://localhost:5173');
    for (const url of ['/apis', '/apix/y']) {
      const response = await request(app).get(url);
      expect(response.headers['content-security-policy'], url).toBe(WEB_CSP);
    }
  });

  it('no permite unsafe-inline, unsafe-eval, comodines, data: ni http(s) externos en ninguna directiva', () => {
    for (const [name, values] of parseCsp(WEB_CSP)) {
      for (const value of values) {
        expect(value, name).not.toMatch(/unsafe-|^\*$|^data:$|^https?:/);
      }
    }
  });

  it('solo scripts y estilos propios (sin eval ni estilos en línea)', () => {
    const csp = parseCsp(WEB_CSP);
    expect(csp.get('script-src')).toEqual(["'self'"]);
    expect(csp.get('style-src')).toEqual(["'self'"]);
    expect(csp.has('style-src-attr')).toBe(false);
    expect(csp.has('script-src-attr')).toBe(false);
  });

  it('solo permite blob: en imágenes (vista previa del recorte de fotos)', () => {
    const csp = parseCsp(WEB_CSP);
    expect(csp.get('img-src')).toEqual(["'self'", 'blob:']);
    for (const [name, values] of csp) {
      if (name !== 'img-src') expect(values, name).not.toContain('blob:');
    }
  });

  it('cierra plugins, marcos, incrustación, base y formularios externos', () => {
    const csp = parseCsp(WEB_CSP);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('frame-src')).toEqual(["'none'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
    expect(csp.get('form-action')).toEqual(["'self'"]);
    expect(csp.get('connect-src')).toEqual(["'self'"]);
  });
});

describe('createSecurityHeaders: resto de cabeceras (iguales en la API y en la web)', () => {
  it.each(['/api/x', '/x'])('cabeceras por defecto de Helmet en %s', async (url) => {
    const { headers } = await request(appFor('http://localhost:5173')).get(url);
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(headers['x-powered-by']).toBeUndefined();
  });

  it.each(['/api/x', '/x'])('con una web http (desarrollo) no emite HSTS en %s', async (url) => {
    const { headers } = await request(appFor('http://localhost:5173')).get(url);
    expect(headers['strict-transport-security']).toBeUndefined();
  });

  it.each(['/api/x', '/x'])(
    'con una web https emite HSTS de 180 días, sin includeSubDomains ni preload, en %s',
    async (url) => {
      const { headers } = await request(appFor('https://app.example.com')).get(url);
      expect(headers['strict-transport-security']).toBe('max-age=15552000');
    },
  );
});

describe('noStore', () => {
  it('añade Cache-Control: no-store', async () => {
    const app = express();
    app.use(noStore);
    app.get('/x', (_req, res) => {
      res.json({});
    });
    expect((await request(app).get('/x')).headers['cache-control']).toBe('no-store');
  });
});
