import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const clientDir = path.join(import.meta.dirname, '..');
const publicDir = path.join(clientDir, 'public');

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose: string;
}
interface Manifest {
  id: string;
  name: string;
  short_name: string;
  description: string;
  lang: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: ManifestIcon[];
}

const manifest = JSON.parse(
  fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8'),
) as Manifest;
const indexHtml = fs.readFileSync(path.join(clientDir, 'index.html'), 'utf8');
const indexCss = fs.readFileSync(path.join(clientDir, 'src/index.css'), 'utf8');

// Cabecera (IHDR) de un PNG: tamaño, profundidad y tipo de color. Sin dependencias.
const readPng = (file: string) => {
  const bytes = fs.readFileSync(file);
  const signature = bytes.subarray(0, 8).toString('hex');
  return {
    validSignature: signature === '89504e470d0a1a0a',
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    bitDepth: bytes[24],
    colorType: bytes[25], // 2 = RGB sin canal alfa (opaco)
    bytes: bytes.length,
  };
};

describe('manifest de la PWA (public/manifest.webmanifest)', () => {
  it('identidad y comportamiento de instalación', () => {
    expect(manifest.name).toBe('Evolución Canina');
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.description).toBeTruthy();
    expect(manifest.lang).toBe('es');
    expect(manifest.display).toBe('standalone');
    expect(manifest.id).toBe('/');
    expect(manifest.scope).toBe('/');
  });

  it('start_url está dentro del alcance y es la zona privada de la aplicación', () => {
    const start = new URL(manifest.start_url, 'https://ejemplo.test');
    expect(start.pathname).toBe('/app');
    expect(start.pathname.startsWith(manifest.scope)).toBe(true);
    expect(start.origin).toBe('https://ejemplo.test'); // ruta relativa: mismo origen
  });

  it('los colores reutilizan la identidad visual (brand-900 de index.css) y el de index.html coincide', () => {
    const brand900 = /--color-brand-900:\s*(#[0-9a-f]{6})/i.exec(indexCss)?.[1];
    const metaTheme = /<meta name="theme-color" content="(#[0-9a-f]{6})"/i.exec(indexHtml)?.[1];

    expect(brand900).toBeTruthy();
    expect(manifest.theme_color.toLowerCase()).toBe(brand900?.toLowerCase());
    expect(metaTheme?.toLowerCase()).toBe(manifest.theme_color.toLowerCase());
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('declara los iconos exigidos para instalar: 192 y 512 (any) y la versión maskable', () => {
    const has = (size: string, purpose: string) =>
      manifest.icons.some((icon) => icon.sizes === size && icon.purpose === purpose);

    expect(has('192x192', 'any')).toBe(true);
    expect(has('512x512', 'any')).toBe(true);
    expect(has('192x192', 'maskable')).toBe(true);
    expect(has('512x512', 'maskable')).toBe(true);
    expect(manifest.icons).toHaveLength(4);
  });

  it('cada purpose es exactamente «any» o «maskable» (nunca combinados) y los src son únicos y de /icons/', () => {
    for (const icon of manifest.icons) {
      expect(['any', 'maskable']).toContain(icon.purpose);
      expect(icon.type).toBe('image/png');
      expect(icon.src).toMatch(/^\/icons\/[a-z0-9-]+\.png$/);
    }
    expect(new Set(manifest.icons.map((icon) => icon.src)).size).toBe(manifest.icons.length);
  });

  it.each([0, 1, 2, 3])(
    'el icono %i existe, es un PNG válido y su tamaño real coincide con lo declarado',
    (index) => {
      const icon = manifest.icons[index] as ManifestIcon;
      const file = path.join(publicDir, icon.src);

      expect(fs.existsSync(file), icon.src).toBe(true);
      const png = readPng(file);
      const [width, height] = icon.sizes.split('x').map(Number);
      expect(png.validSignature).toBe(true);
      expect([png.width, png.height]).toEqual([width, height]);
      // Opaco (RGB sin alfa, 8 bits): un icono maskable no puede tener transparencia, y el «any» tampoco la necesita.
      expect(png.colorType).toBe(2);
      expect(png.bitDepth).toBe(8);
      expect(png.bytes).toBeLessThan(150_000);
    },
  );

  it('el icono maskable y el «any» son archivos distintos', () => {
    const any512 = fs.readFileSync(path.join(publicDir, 'icons/icon-512.png'));
    const maskable512 = fs.readFileSync(path.join(publicDir, 'icons/icon-maskable-512.png'));

    expect(any512.equals(maskable512)).toBe(false);
  });
});

describe('metadatos de instalación en client/index.html', () => {
  it('enlaza el manifest y conserva los iconos de pestaña existentes', () => {
    expect(indexHtml).toMatch(/<link rel="manifest" href="\/manifest\.webmanifest"/);
    expect(indexHtml).toContain('rel="apple-touch-icon" href="/apple-touch-icon.png"');
    expect(indexHtml).toContain('href="/favicon.ico"');
    expect(fs.existsSync(path.join(publicDir, 'apple-touch-icon.png'))).toBe(true);
  });

  it('lleva los metadatos de instalación para Android e iOS', () => {
    expect(indexHtml).toMatch(/<meta name="theme-color" content="#[0-9a-f]{6}"/i);
    expect(indexHtml).toContain('<meta name="mobile-web-app-capable" content="yes"');
    expect(indexHtml).toContain('<meta name="apple-mobile-web-app-capable" content="yes"');
    expect(indexHtml).toContain(
      '<meta name="apple-mobile-web-app-title" content="Evolución Canina"',
    );
    expect(indexHtml).toMatch(
      /<meta name="apple-mobile-web-app-status-bar-style" content="default"/,
    );
  });

  it('no añade scripts ni estilos en línea (la CSP de la web no los permite)', () => {
    expect(indexHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(indexHtml).not.toMatch(/<style[\s>]/i);
    expect(indexHtml).not.toMatch(/\sstyle="/i);
    expect(indexHtml).not.toMatch(/\son[a-z]+="/i);
  });

  it('el service worker y el manifest están en public/ (se copian tal cual al build, sin hash)', () => {
    expect(fs.existsSync(path.join(publicDir, 'sw.js'))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, 'manifest.webmanifest'))).toBe(true);
  });
});
