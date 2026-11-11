import {
  PET_PHOTO_MAX_BYTES,
  detectPetPhotoType,
  inspectPetPhoto,
  isPetPhotoContentType,
} from '@dog-training/shared';
import { describe, expect, it } from 'vitest';
import { jpegImage, pngImage, webpImage } from '../testing/petPhotoFixtures.js';

// Validación del CONTENIDO real de las fotografías (formato, tamaño, dimensiones), compartida por el
// cliente y el servidor.

describe('detectPetPhotoType', () => {
  it('reconoce JPEG, PNG y WebP por su firma', () => {
    expect(detectPetPhotoType(jpegImage(512))).toBe('image/jpeg');
    expect(detectPetPhotoType(pngImage(512))).toBe('image/png');
    expect(detectPetPhotoType(webpImage(512))).toBe('image/webp');
  });

  it('rechaza GIF, SVG, HTML, texto y datos vacíos o truncados', () => {
    const samples = [
      Buffer.from('GIF89a......'),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      Buffer.from('<!doctype html><script>alert(1)</script>'),
      Buffer.from('hola'),
      Buffer.alloc(0),
      Buffer.from([0xff, 0xd8]),
    ];
    for (const bytes of samples) expect(detectPetPhotoType(bytes)).toBeNull();
  });

  it('un RIFF que no es WebP no se acepta', () => {
    expect(detectPetPhotoType(Buffer.from('RIFF\0\0\0\0WAVEfmt '))).toBeNull();
  });
});

describe('isPetPhotoContentType', () => {
  it('solo admite los tres tipos acordados', () => {
    expect(isPetPhotoContentType('image/jpeg')).toBe(true);
    expect(isPetPhotoContentType('image/png')).toBe(true);
    expect(isPetPhotoContentType('image/webp')).toBe(true);
    expect(isPetPhotoContentType('image/gif')).toBe(false);
    expect(isPetPhotoContentType('image/svg+xml')).toBe(false);
    expect(isPetPhotoContentType('text/html')).toBe(false);
  });
});

describe('inspectPetPhoto', () => {
  it('acepta imágenes cuadradas válidas y devuelve tipo y dimensiones reales', () => {
    expect(inspectPetPhoto(jpegImage(512))).toEqual({
      ok: true,
      contentType: 'image/jpeg',
      width: 512,
      height: 512,
      byteSize: jpegImage(512).length,
    });
    expect(inspectPetPhoto(pngImage(300))).toMatchObject({ ok: true, width: 300, height: 300 });
    for (const kind of ['VP8L', 'VP8 ', 'VP8X'] as const) {
      expect(inspectPetPhoto(webpImage(256, 256, kind))).toMatchObject({
        ok: true,
        contentType: 'image/webp',
        width: 256,
        height: 256,
      });
    }
  });

  it('lee las dimensiones de cada formato (una no cuadrada se rechaza por eso)', () => {
    const notSquare = { ok: false, reason: 'not_square' };
    expect(inspectPetPhoto(pngImage(400, 300))).toEqual(notSquare);
    expect(inspectPetPhoto(jpegImage(600, 512))).toEqual(notSquare);
    for (const kind of ['VP8L', 'VP8 ', 'VP8X'] as const) {
      expect(inspectPetPhoto(webpImage(500, 300, kind))).toEqual(notSquare);
    }
  });

  it('rechaza lado fuera de rango', () => {
    expect(inspectPetPhoto(pngImage(32))).toEqual({ ok: false, reason: 'bad_dimensions' });
    expect(inspectPetPhoto(pngImage(2048))).toEqual({ ok: false, reason: 'bad_dimensions' });
    expect(inspectPetPhoto(jpegImage(0))).toEqual({ ok: false, reason: 'bad_dimensions' });
  });

  it('valida el tamaño: el límite exacto se admite y un byte más no', () => {
    expect(inspectPetPhoto(jpegImage(512, 512, PET_PHOTO_MAX_BYTES)).ok).toBe(true);
    expect(inspectPetPhoto(jpegImage(512, 512, PET_PHOTO_MAX_BYTES + 1))).toEqual({
      ok: false,
      reason: 'too_large',
    });
    expect(inspectPetPhoto(Buffer.alloc(0))).toEqual({ ok: false, reason: 'empty' });
  });

  it('rechaza lo que no es una imagen aunque se declare como tal', () => {
    expect(inspectPetPhoto(Buffer.from('<svg></svg>'))).toEqual({
      ok: false,
      reason: 'unsupported_type',
    });
  });

  it('una cabecera válida sin dimensiones legibles es ilegible', () => {
    expect(inspectPetPhoto(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toEqual({
      ok: false,
      reason: 'unreadable',
    });
    const truncatedPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    expect(inspectPetPhoto(truncatedPng)).toEqual({ ok: false, reason: 'unreadable' });
  });
});
