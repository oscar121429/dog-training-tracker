import fs from 'node:fs';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { buildHttpConfig } from './config/http.js';
import { cacheControlFor } from './middleware/clientApp.js';
import { createSecurityHeaders } from './middleware/securityHeaders.js';
import { testAppDeps } from './testing/testApp.js';

// vercel.json duplica a propósito lo que el servidor Express hace con la web (cabeceras de seguridad, CSP,
// caché y SPA fallback), porque en Vercel esos archivos los sirve el CDN y no Express. Estas pruebas hacen
// que las dos configuraciones no puedan divergir sin que falle un test. No usan red ni bases de datos.
//
// LÍMITE: el emparejamiento de rutas de abajo es una aproximación de la sintaxis de vercel.json (literales y
// grupos entre paréntesis con expresiones regulares). Que Vercel interprete cada «source» igual se comprueba
// en el primer despliegue de prueba.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}
interface VercelConfig {
  framework: unknown;
  installCommand: string;
  buildCommand: string;
  outputDirectory: string;
  regions: string[];
  functions: Record<string, { maxDuration: number; includeFiles: string }>;
  rewrites: { source: string; destination: string }[];
  headers: HeaderRule[];
}

const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')) as VercelConfig;

// «source» de vercel.json -> RegExp: los literales se escapan y los grupos (…) se toman como expresión regular.
const toRegExp = (source: string): RegExp => {
  let out = '';
  let i = 0;
  while (i < source.length) {
    if (source.charAt(i) === '(') {
      let depth = 0;
      let j = i;
      for (; j < source.length; j += 1) {
        const c = source.charAt(j);
        if (c === '\\') {
          j += 1;
        } else if (c === '(') {
          depth += 1;
        } else if (c === ')') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      out += source.slice(i, j + 1);
      i = j + 1;
    } else {
      out += source.charAt(i).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  return new RegExp(`^${out}$`);
};

const matches = (source: string, requestPath: string): boolean =>
  toRegExp(source).test(requestPath);

// Primera regla de rewrite que casa (Vercel las aplica en orden, y solo si no existe ya un archivo).
const rewriteDestination = (requestPath: string): string | undefined =>
  config.rewrites.find((rule) => matches(rule.source, requestPath))?.destination;

const headersFor = (requestPath: string, key: string): string[] =>
  config.headers
    .filter((rule) => matches(rule.source, requestPath))
    .flatMap((rule) => rule.headers.filter((h) => h.key.toLowerCase() === key.toLowerCase()))
    .map((h) => h.value);

// Cabeceras que añade helmet (las mismas de createApp) para una ruta de la web o de la API.
const helmetHeaders = (requestPath: string): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    const req = new IncomingMessage(new Socket());
    (req as unknown as { path: string }).path = requestPath;
    const res = new ServerResponse(req);
    createSecurityHeaders(buildHttpConfig({ APP_ORIGIN: 'https://app.example.com' }))(
      req as never,
      res as never,
      (error?: unknown) => (error ? reject(error) : resolve(res.getHeaders())),
    );
  });

const INDEX_MARKER = 'build-falso-vercel';
let distDir: string;
let app: ReturnType<typeof createApp>;

// Build falso del cliente con los mismos archivos que genera Vite y copia de client/public.
const DIST_FILES = [
  'index.html',
  'sw.js',
  'manifest.webmanifest',
  'favicon.ico',
  'favicon-32.png',
  'favicon-48.png',
  'apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-maskable-512.png',
  'assets/index-AbC123.js',
  'assets/index-AbC123.css',
  'assets/inter-latin-wght-normal-XyZ789.woff2',
];

beforeAll(() => {
  distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dogapp-vercel-'));
  for (const file of DIST_FILES) {
    const target = path.join(distDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // El manifiesto se sirve como application/manifest+json: debe ser JSON válido para que el cliente de
    // pruebas pueda leerlo.
    const content =
      file === 'index.html'
        ? `<!doctype html>${INDEX_MARKER}`
        : file === 'manifest.webmanifest'
          ? '{}'
          : 'x';
    fs.writeFileSync(target, content);
  }
  app = createApp(
    testAppDeps({
      checkDatabase: async () => true,
      clientDistDir: distDir,
      httpConfig: buildHttpConfig({ APP_ORIGIN: 'https://app.example.com' }),
    }),
  );
});

afterAll(() => {
  fs.rmSync(distDir, { recursive: true, force: true });
});

describe('vercel.json: proyecto y función', () => {
  it('región de Frankfurt, build del monorepo y salida del cliente', () => {
    expect(config.regions).toEqual(['fra1']);
    expect(config.framework).toBeNull();
    expect(config.buildCommand).toBe('npm run build');
    expect(config.installCommand).toBe('npm ci --include=dev');
    expect(config.outputDirectory).toBe('client/dist');
  });

  it('la función de la API es api/index.mjs, incluye server/dist y tiene una duración acotada', () => {
    const entry = config.functions['api/index.mjs'];
    expect(entry).toBeDefined();
    expect(entry?.includeFiles).toBe('server/dist/**');
    expect(entry?.maxDuration).toBeGreaterThan(0);
    expect(entry?.maxDuration).toBeLessThanOrEqual(60);
    expect(fs.existsSync(path.join(ROOT, 'api/index.mjs'))).toBe(true);
  });

  it('api/index.mjs reexporta el handler de server/dist/vercel.js como exportación por defecto', () => {
    const source = fs.readFileSync(path.join(ROOT, 'api/index.mjs'), 'utf8');
    expect(source).toMatch(
      /export \{ handler as default \} from '\.\.\/server\/dist\/vercel\.js';/,
    );
    // El módulo fuente que se compila a ese archivo existe y exporta `handler`.
    expect(fs.readFileSync(path.join(ROOT, 'server/src/vercel.ts'), 'utf8')).toMatch(
      /export const handler\b/,
    );
  });

  it('el comando de build compila shared, server (genera dist/vercel.js) y client', () => {
    const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(rootPkg.scripts.build).toContain('-w shared');
    expect(rootPkg.scripts.build).toContain('-w server');
    expect(rootPkg.scripts.build).toContain('-w client');
    const tsconfig = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'server/tsconfig.json'), 'utf8'),
    ) as { compilerOptions: { rootDir: string; outDir: string } };
    expect(tsconfig.compilerOptions.rootDir).toBe('src');
    expect(tsconfig.compilerOptions.outDir).toBe('dist');
  });
});

describe('vercel.json: rewrites (API y SPA) frente al servidor Express', () => {
  it.each(['/api/health/live', '/api/auth/login', '/api/pets/3f2504e0/photo'])(
    'la API (%s) va a la función',
    (p) => {
      expect(rewriteDestination(p)).toBe('/api');
    },
  );

  it('la API nunca cae en el fallback SPA', () => {
    for (const p of ['/api/x', '/api/auth/session', '/api/pets']) {
      expect(rewriteDestination(p)).not.toBe('/index.html');
    }
  });

  // Rutas que NO son archivos del build: Express las resuelve con el fallback SPA (index.html) o con 404.
  it.each([
    '/',
    '/login',
    '/register',
    '/verify-email',
    '/app',
    '/app/mascotas',
    '/app/mascotas/3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    '/app/entrenar/dia',
  ])(
    'la ruta de la web %s: Express devuelve index.html y vercel.json la reescribe a /index.html',
    async (p) => {
      const response = await request(app).get(p);
      expect(response.status).toBe(200);
      expect(response.text).toContain(INDEX_MARKER);
      expect(rewriteDestination(p)).toBe('/index.html');
    },
  );

  it.each([
    '/assets/index-NOEXISTE.js',
    '/assets/otro.css',
    '/robots.txt',
    '/.env',
    '/.git/config',
    '/app/.oculto',
    '/falta.png',
  ])('%s: Express da 404 (no HTML) y vercel.json no la reescribe al fallback SPA', async (p) => {
    const response = await request(app).get(p);
    expect(response.status).toBe(404);
    expect(response.text).not.toContain(INDEX_MARKER);
    expect(rewriteDestination(p)).not.toBe('/index.html');
  });

  it('ningún archivo con extensión del build se reescribe al fallback SPA', () => {
    for (const file of DIST_FILES) {
      expect(rewriteDestination(`/${file}`)).not.toBe('/index.html');
    }
  });
});

describe('vercel.json: cabeceras de seguridad frente a helmet', () => {
  const WEB_SOURCE = '/((?!api/).*)';

  it('hay una regla de cabeceras de seguridad para toda la web y no alcanza a /api', () => {
    const rule = config.headers.find((r) => r.source === WEB_SOURCE);
    expect(rule).toBeDefined();
    for (const p of ['/', '/login', '/app/mascotas', '/assets/x.js', '/sw.js']) {
      expect(matches(WEB_SOURCE, p)).toBe(true);
    }
    for (const p of ['/api/health', '/api/auth/login', '/api/x/y']) {
      expect(matches(WEB_SOURCE, p)).toBe(false);
    }
  });

  it('son EXACTAMENTE las que pone helmet a las rutas de la web (CSP incluida)', async () => {
    const rule = config.headers.find((r) => r.source === WEB_SOURCE);
    const fromJson = Object.fromEntries(
      (rule?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]),
    );

    const fromHelmet = await helmetHeaders('/app/mascotas');

    expect(fromJson).toEqual(fromHelmet);
  });

  it('la CSP de la web no usa unsafe-inline ni unsafe-eval y prohíbe incrustar la web', () => {
    const csp = headersFor('/login', 'Content-Security-Policy')[0] ?? '';
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });

  it('las respuestas de la API conservan su propia CSP (la pone la función, no vercel.json)', async () => {
    const api = await helmetHeaders('/api/auth/login');
    expect(api['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'");
    expect(headersFor('/api/auth/login', 'Content-Security-Policy')).toEqual([]);
  });
});

describe('vercel.json: política de caché frente a Express', () => {
  const cacheFor = (p: string): string[] => headersFor(p, 'Cache-Control');

  // Rutas y archivos del build: cada uno debe recibir EXACTAMENTE una regla de caché y coincidir con lo que
  // responde Express (cacheControlFor para archivos; revalidar el fallback SPA).
  it.each(['/', '/login', '/app/mascotas', ...DIST_FILES.map((f) => `/${f}`)])(
    '%s: misma Cache-Control que Express y una sola regla',
    async (p) => {
      const response = await request(app).get(p);
      expect(response.status).toBe(200);
      const rules = cacheFor(p);
      expect(rules).toHaveLength(1);
      expect(rules[0]).toBe(response.headers['cache-control']);
    },
  );

  it('cada archivo de client/public recibe la misma caché que le daría Express, con una sola regla', () => {
    const publicDir = path.join(ROOT, 'client/public');
    const files = fs
      .readdirSync(publicDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(publicDir, path.join(entry.parentPath, entry.name)))
      .map((rel) => rel.split(path.sep).join('/'));
    expect(files.length).toBeGreaterThan(0);
    for (const rel of files) {
      const rules = cacheFor(`/${rel}`);
      expect(rules, `/${rel}`).toHaveLength(1);
      expect(rules[0], `/${rel}`).toBe(cacheControlFor(rel));
    }
  });

  it('index.html del cliente (en la raíz de client/) también se revalida', () => {
    expect(fs.existsSync(path.join(ROOT, 'client/index.html'))).toBe(true);
    expect(cacheFor('/index.html')).toEqual([cacheControlFor('index.html')]);
  });

  it('los archivos con hash de /assets son inmutables y los que cambian en cada despliegue, no', () => {
    expect(cacheFor('/assets/index-AbC123.js')).toEqual(['public, max-age=31536000, immutable']);
    for (const p of ['/sw.js', '/manifest.webmanifest', '/index.html', '/app/mascotas']) {
      expect(cacheFor(p)).toEqual(['no-cache']);
    }
  });

  it('la API no recibe ninguna regla de caché de vercel.json', () => {
    for (const p of ['/api/health', '/api/pets', '/api/pets/3f2504e0/photo']) {
      expect(cacheFor(p)).toEqual([]);
    }
  });
});
