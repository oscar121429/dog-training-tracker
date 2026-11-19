import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// main.tsx no se puede importar en un test (monta la aplicación), así que se lee su código fuente.
const source = fs.readFileSync(path.join(import.meta.dirname, 'main.tsx'), 'utf8');

// Sentencias `import ... from '...'` / `import '...'` en el orden en que aparecen.
const imports = [...source.matchAll(/^import\s+(?:[^;]*?\s+from\s+)?['"]([^'"]+)['"];?/gm)].map(
  (match) => match[1],
);

describe('punto de entrada del cliente (main.tsx)', () => {
  it('importa la inicialización jitless de Zod ANTES que cualquier otro módulo', () => {
    // Si algún módulo que construye esquemas Zod se evaluara antes, Zod probaría Function('') y la CSP
    // (sin unsafe-eval) registraría una violación script-src eval en cada carga de página.
    expect(imports.length).toBeGreaterThan(1);
    expect(imports[0]).toBe('@dog-training/shared/jitless');
  });

  it('lo importa solo por su subpath de efectos (sin enlazar nombres)', () => {
    expect(source).toMatch(/^import '@dog-training\/shared\/jitless';$/m);
  });

  it('no carga la inicialización jitless en ningún otro módulo del cliente', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          if (full !== path.join(import.meta.dirname, 'main.tsx')) {
            if (fs.readFileSync(full, 'utf8').includes('shared/jitless')) offenders.push(full);
          }
        }
      }
    };
    walk(import.meta.dirname);

    expect(offenders).toEqual([]);
  });
});

describe('punto de entrada del cliente (main.tsx): registro del service worker', () => {
  // Sin comentarios (hablan del service worker para explicar cuándo se registra).
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

  it('importa el registro del service worker', () => {
    expect(imports).toContain('./lib/serviceWorker');
  });

  it('el registro está dentro de un bloque `if (import.meta.env.PROD)`: solo en producción', () => {
    const guard = code.indexOf('if (import.meta.env.PROD) {');
    const call = code.indexOf('registerServiceWorker({');

    expect(guard).toBeGreaterThan(-1);
    expect(call).toBeGreaterThan(guard);
    // Y no hay ninguna otra llamada a registerServiceWorker ni a navigator.serviceWorker.register.
    expect(code.match(/registerServiceWorker\(/g)).toHaveLength(1);
    expect(code).not.toMatch(/serviceWorker\.register/);
  });

  it('se registra tras la carga de la página (o de inmediato si ya terminó)', () => {
    expect(code).toMatch(/document\.readyState === 'complete'/);
    expect(code).toMatch(/addEventListener\('load', register, \{ once: true \}\)/);
  });

  it('ningún otro módulo del cliente registra service workers', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          const isAllowed =
            full === path.join(import.meta.dirname, 'main.tsx') ||
            full === path.join(import.meta.dirname, 'lib/serviceWorker.ts');
          if (!isAllowed && /serviceWorker/.test(fs.readFileSync(full, 'utf8')))
            offenders.push(full);
        }
      }
    };
    walk(import.meta.dirname);

    expect(offenders).toEqual([]);
  });
});
