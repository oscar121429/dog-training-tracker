import { inspectPetPhoto } from '@dog-training/shared';
import { describe, expect, it } from 'vitest';
import { jpegImage, pngImage } from '../testing/petPhotoFixtures.js';
import { stripImageMetadata } from './stripImageMetadata.js';

const be16 = (v: number) => [(v >> 8) & 0xff, v & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const contains = (data: Buffer, text: string) => data.includes(Buffer.from(text, 'latin1'));

// Inserta segmentos tras la cabecera SOI del JPEG de pruebas.
const jpegWith = (segments: Array<[number, string]>) => {
  const base = jpegImage(512);
  const extra = segments.flatMap(([marker, text]) => [
    0xff,
    marker,
    ...be16(2 + text.length),
    ...ascii(text),
  ]);
  return Buffer.concat([base.subarray(0, 2), Buffer.from(extra), base.subarray(2)]);
};

describe('stripImageMetadata: JPEG', () => {
  it('quita EXIF (con GPS), XMP, IPTC y comentarios y conserva JFIF', () => {
    const dirty = jpegWith([
      [0xe1, 'Exif\0\0GPSLatitude=40.4'],
      [0xe1, 'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>'],
      [0xed, 'Photoshop 3.0\0IPTC'],
      [0xfe, 'comentario privado'],
    ]);
    const clean = stripImageMetadata(dirty, 'image/jpeg')!;
    for (const text of ['Exif', 'GPSLatitude', 'xmpmeta', 'Photoshop', 'comentario privado']) {
      expect(contains(clean, text)).toBe(false);
    }
    expect(contains(clean, 'JFIF')).toBe(true);
    expect(clean.length).toBeLessThan(dirty.length);
  });

  it('el resultado sigue siendo un JPEG válido con las mismas dimensiones', () => {
    const clean = stripImageMetadata(jpegWith([[0xe1, 'Exif\0\0x']]), 'image/jpeg')!;
    expect(inspectPetPhoto(clean)).toMatchObject({ ok: true, width: 512, height: 512 });
  });

  it('conserva el perfil de color ICC (APP2)', () => {
    const clean = stripImageMetadata(jpegWith([[0xe2, 'ICC_PROFILE\0datos']]), 'image/jpeg')!;
    expect(contains(clean, 'ICC_PROFILE')).toBe(true);
  });

  it('un JPEG sin metadatos queda idéntico', () => {
    const image = jpegImage(512);
    expect(Buffer.compare(stripImageMetadata(image, 'image/jpeg')!, image)).toBe(0);
  });

  it('una estructura corrupta devuelve null (se rechaza)', () => {
    const broken = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2, 3, 4]);
    expect(stripImageMetadata(broken, 'image/jpeg')).toBeNull();
  });
});

const chunk = (name: string, data: number[]) => [
  ...[24, 16, 8, 0].map((shift) => (data.length >>> shift) & 0xff),
  ...ascii(name),
  ...data,
  0,
  0,
  0,
  0,
];

describe('stripImageMetadata: PNG', () => {
  it('quita eXIf, tEXt, iTXt, zTXt y tIME y conserva la imagen', () => {
    const base = pngImage(512);
    const extra = [
      ...chunk('eXIf', ascii('GPS')),
      ...chunk('tEXt', ascii('Author\0Ana')),
      ...chunk('iTXt', ascii('XML:com.adobe.xmp')),
      ...chunk('zTXt', ascii('x')),
      ...chunk('tIME', [0, 0, 0, 0, 0, 0, 0]),
    ];
    const dirty = Buffer.concat([base, Buffer.from(extra)]);
    const clean = stripImageMetadata(dirty, 'image/png')!;
    for (const text of ['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME', 'Author']) {
      expect(contains(clean, text)).toBe(false);
    }
    expect(inspectPetPhoto(clean)).toMatchObject({ ok: true, width: 512 });
  });

  it('un PNG truncado devuelve null', () => {
    expect(stripImageMetadata(pngImage(512).subarray(0, 30), 'image/png')).toBeNull();
  });
});

const webpWith = (chunks: Array<[string, number[]]>) => {
  const body = chunks.flatMap(([name, data]) => {
    const padded = data.length % 2 ? [...data, 0] : data;
    return [...ascii(name), data.length & 0xff, (data.length >> 8) & 0xff, 0, 0, ...padded];
  });
  const size = 4 + body.length;
  return Buffer.from([
    ...ascii('RIFF'),
    size & 0xff,
    (size >> 8) & 0xff,
    (size >> 16) & 0xff,
    0,
    ...ascii('WEBP'),
    ...body,
  ]);
};

describe('stripImageMetadata: WebP', () => {
  it('quita EXIF y XMP, apaga sus indicadores en VP8X y corrige el tamaño RIFF', () => {
    const vp8x = [0x2c, 0, 0, 0, 0xff, 0x01, 0, 0xff, 0x01, 0];
    const dirty = webpWith([
      ['VP8X', vp8x],
      ['EXIF', ascii('GPS-datos')],
      ['VP8L', [0x2f, 0, 0, 0, 0]],
      ['XMP ', ascii('<x/>')],
    ]);
    const clean = stripImageMetadata(dirty, 'image/webp')!;
    expect(contains(clean, 'EXIF')).toBe(false);
    expect(contains(clean, 'XMP ')).toBe(false);
    expect(contains(clean, 'VP8L')).toBe(true);
    // Indicadores EXIF/XMP apagados; el resto (0x20 ICC) intacto.
    expect(clean[20]).toBe(0x2c & ~0x0c);
    expect(clean.readUInt32LE(4)).toBe(clean.length - 8);
  });

  it('un WebP truncado devuelve null', () => {
    const dirty = webpWith([['VP8L', [0x2f, 0, 0, 0, 0]]]).subarray(0, 18);
    expect(stripImageMetadata(dirty, 'image/webp')).toBeNull();
  });
});
