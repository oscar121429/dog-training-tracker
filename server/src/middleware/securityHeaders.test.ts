import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildHttpConfig } from '../config/http.js';
import { noStore } from './noStore.js';
import { createSecurityHeaders } from './securityHeaders.js';

const appFor = (origin: string) => {
  const app = express();
  app.disable('x-powered-by');
  app.use(createSecurityHeaders(buildHttpConfig({ APP_ORIGIN: origin })));
  app.get('/x', (_req, res) => {
    res.json({ ok: true });
  });
  return app;
};

describe('createSecurityHeaders', () => {
  it('CSP propia de una API JSON: nada cargable y sin marcos', async () => {
    const response = await request(appFor('http://localhost:5173')).get('/x');
    expect(response.headers['content-security-policy']).toBe(
      "default-src 'none';frame-ancestors 'none'",
    );
  });

  it('cabeceras por defecto de Helmet que importan para una API', async () => {
    const { headers } = await request(appFor('http://localhost:5173')).get('/x');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(headers['x-powered-by']).toBeUndefined();
  });

  it('con una web http (desarrollo) no emite HSTS', async () => {
    const { headers } = await request(appFor('http://localhost:5173')).get('/x');
    expect(headers['strict-transport-security']).toBeUndefined();
  });

  it('con una web https emite HSTS de 180 días, sin includeSubDomains ni preload', async () => {
    const { headers } = await request(appFor('https://app.example.com')).get('/x');
    expect(headers['strict-transport-security']).toBe('max-age=15552000');
  });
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
