import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadEnv } from './env.js';

// Arranque de producción desde la raíz (`npm start`) y versión de Node. Comprobaciones estáticas: no se
// arranca ningún servidor ni se abre ninguna conexión (el servidor real necesita una base de datos).
const root = path.resolve(import.meta.dirname, '../../..');
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');
const readJson = <T>(relative: string) => JSON.parse(read(relative)) as T;

interface PackageJson {
  scripts: Record<string, string>;
  engines?: { node?: string };
}
const rootPackage = readJson<PackageJson>('package.json');
const serverPackage = readJson<PackageJson>('server/package.json');

describe('arranque de producción desde la raíz: npm start', () => {
  it('el script start de la raíz delega en el arranque del workspace server', () => {
    expect(rootPackage.scripts.start).toBe('npm run start -w server');
  });

  it('el arranque de server ejecuta el JavaScript compilado, no el código fuente', () => {
    expect(serverPackage.scripts.start).toBe('node dist/server.js');
    expect(serverPackage.scripts.start).not.toMatch(/tsx|ts-node|watch/);
  });

  it('el build deja server/dist/server.js donde lo espera el arranque', () => {
    const tsconfig = readJson<{ compilerOptions: { outDir: string; rootDir: string } }>(
      'server/tsconfig.json',
    );

    // src/server.ts → dist/server.js
    expect(tsconfig.compilerOptions.outDir).toBe('dist');
    expect(tsconfig.compilerOptions.rootDir).toBe('src');
    expect(fs.existsSync(path.join(root, 'server/src/server.ts'))).toBe(true);
  });

  it('el build compila shared, server y client, en ese orden', () => {
    const build = rootPackage.scripts.build ?? '';
    const positions = ['-w shared', '-w server', '-w client'].map((workspace) =>
      build.indexOf(`npm run build ${workspace}`),
    );

    expect(positions.every((position) => position > -1)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('server.ts busca la web en ../../client/dist, que es donde la deja el build de Vite', () => {
    const serverSource = read('server/src/server.ts');
    const viteConfig = read('client/vite.config.ts');

    expect(serverSource).toContain("path.resolve(import.meta.dirname, '../../client/dist')");
    // Sin outDir propio, Vite escribe en client/dist.
    expect(viteConfig).not.toMatch(/outDir/);
    expect(path.resolve(root, 'server/dist', '../../client/dist')).toBe(
      path.join(root, 'client', 'dist'),
    );
  });

  it('solo en producción se sirve la web (NODE_ENV lo pone la plataforma, no el script)', () => {
    expect(read('server/src/server.ts')).toMatch(/env\.NODE_ENV === 'production'/);
    // Poner NODE_ENV=production en un script de npm no funciona igual en Windows y en Linux.
    expect(rootPackage.scripts.start).not.toMatch(/NODE_ENV/);
    expect(serverPackage.scripts.start).not.toMatch(/NODE_ENV/);
  });

  it('arrancar no compila, no migra, no instala y no ejecuta nada más', () => {
    for (const command of [rootPackage.scripts.start, serverPackage.scripts.start]) {
      expect(command).not.toMatch(/build|migrate|install|npx|tsc|seed|&&|;|\|/);
    }
  });

  it('no hay ganchos pre/post de start que añadan pasos al arranque', () => {
    for (const scripts of [rootPackage.scripts, serverPackage.scripts]) {
      expect(Object.keys(scripts).filter((name) => /^(pre|post)start(:|$)/.test(name))).toEqual([]);
    }
  });

  it('acepta el PORT que inyecta Render (10000 por defecto) y cualquier otro puerto válido', () => {
    const base = { DATABASE_URL: 'postgresql://u:p@dpg-abc123-a/dogapp_prod' };

    expect(loadEnv({ ...base, PORT: '10000' }).PORT).toBe(10000);
    expect(loadEnv({ ...base, PORT: '8080' }).PORT).toBe(8080);
    expect(loadEnv(base).PORT).toBe(3000); // sin PORT: el valor de desarrollo
    expect(() => loadEnv({ ...base, PORT: '0' })).toThrow(/PORT/);
    expect(() => loadEnv({ ...base, PORT: '70000' })).toThrow(/PORT/);
  });
});

describe('.node-version (la versión de Node que usará Render)', () => {
  const content = read('.node-version');

  it('es una sola línea con una versión, terminada en LF (sin espacios, CR ni BOM)', () => {
    // Render lee el archivo tal cual: un «\r» o un espacio finales harían ilegible la versión.
    expect(content).toMatch(/^\d+(\.\d+){0,2}\n$/);
    expect(content.split('\n')).toHaveLength(2);
    expect(content.charCodeAt(0)).not.toBe(0xfeff);
  });

  it('fija Node 24 (la versión con la que se ha validado el proyecto)', () => {
    expect(content.trim().split('.')[0]).toBe('24');
  });

  it('cumple el mínimo de engines del package.json (>=22)', () => {
    const minimum = Number(/^>=\s*(\d+)/.exec(rootPackage.engines?.node ?? '')?.[1]);

    expect(Number.isInteger(minimum)).toBe(true);
    expect(Number(content.trim().split('.')[0])).toBeGreaterThanOrEqual(minimum);
  });

  it('no hay otra fuente de versión de Node que la contradiga (.nvmrc)', () => {
    const nvmrc = path.join(root, '.nvmrc');

    if (fs.existsSync(nvmrc)) {
      expect(fs.readFileSync(nvmrc, 'utf8').trim().replace(/^v/, '').split('.')[0]).toBe(
        content.trim().split('.')[0],
      );
    }
  });

  it('no está ignorado por Git (si lo estuviera, Render no lo vería)', () => {
    const ignored = read('.gitignore')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#') && !line.startsWith('!'));

    expect(ignored).not.toContain('.node-version');
    expect(ignored).not.toContain('.*');
    expect(ignored.filter((pattern) => /^\.node/.test(pattern))).toEqual([]);
  });
});
