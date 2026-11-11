import type { PetPhotoContentType } from '@dog-training/shared';

// Elimina los metadatos de una fotografía YA validada (inspectPetPhoto), sin decodificar la imagen ni usar
// dependencias: solo se recorren los contenedores y se descartan los bloques de metadatos; los datos de
// imagen se copian tal cual (sin recomprimir, sin pérdida).
//
//  - JPEG: se quitan los segmentos APP1 (EXIF y XMP), APP3–APP15 (p. ej. Photoshop/IPTC en APP13) y los
//    comentarios (COM). Se conservan APP0 (JFIF) y APP2 (perfil de color ICC) y todo lo demás.
//  - PNG: se quitan eXIf, tEXt, zTXt, iTXt y tIME.
//  - WebP: se quitan los bloques EXIF y XMP, se apagan sus indicadores en VP8X y se corrige el tamaño RIFF.
//
// Consecuencia conocida: sin la etiqueta de orientación EXIF, una foto girada subida directamente a la API
// se mostraría sin girar. El cliente ya entrega la imagen orientada y sin EXIF, así que no le afecta.
// Si el contenedor no se puede recorrer con seguridad, se devuelve null y quien llama debe rechazarla.

const u16 = (b: Uint8Array, i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const u32be = (b: Uint8Array, i: number) =>
  (((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>> 0;
const u32le = (b: Uint8Array, i: number) =>
  ((b[i] ?? 0) | ((b[i + 1] ?? 0) << 8) | ((b[i + 2] ?? 0) << 16) | ((b[i + 3] ?? 0) << 24)) >>> 0;
const tag = (b: Uint8Array, i: number) => Buffer.from(b.subarray(i, i + 4)).toString('latin1');

const stripJpeg = (data: Buffer): Buffer | null => {
  const parts: Buffer[] = [data.subarray(0, 2)];
  let offset = 2;
  while (offset + 4 <= data.length) {
    if (data[offset] !== 0xff) return null;
    const marker = data[offset + 1] ?? 0;
    if (marker === 0xff) {
      // Relleno 0xFF: se descarta.
      offset += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      parts.push(data.subarray(offset, offset + 2));
      offset += 2;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(data.subarray(offset));
      return Buffer.concat(parts);
    }
    const length = u16(data, offset + 2);
    if (length < 2 || offset + 2 + length > data.length) return null;
    const end = offset + 2 + length;
    if (marker === 0xda) {
      // Inicio del escaneo: lo que sigue son datos de imagen (hasta el final), sin más segmentos.
      parts.push(data.subarray(offset));
      return Buffer.concat(parts);
    }
    const isMetadata = marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xe2);
    if (!isMetadata) parts.push(data.subarray(offset, end));
    offset = end;
  }
  return null;
};

const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

const stripPng = (data: Buffer): Buffer | null => {
  const parts: Buffer[] = [data.subarray(0, 8)];
  let offset = 8;
  while (offset + 12 <= data.length) {
    const length = u32be(data, offset);
    const end = offset + 12 + length;
    if (end > data.length) return null;
    if (!PNG_DROP.has(tag(data, offset + 4))) parts.push(data.subarray(offset, end));
    offset = end;
  }
  return offset === data.length ? Buffer.concat(parts) : null;
};

const stripWebp = (data: Buffer): Buffer | null => {
  const kept: Buffer[] = [];
  let offset = 12;
  while (offset + 8 <= data.length) {
    const size = u32le(data, offset + 4);
    const padded = size + (size % 2);
    const end = offset + 8 + padded;
    if (end > data.length) return null;
    const name = tag(data, offset);
    if (name !== 'EXIF' && name !== 'XMP ') {
      const chunk = Buffer.from(data.subarray(offset, end));
      // VP8X: se apagan los indicadores de EXIF (0x08) y XMP (0x04).
      if (name === 'VP8X') chunk[8] = (chunk[8] ?? 0) & ~0x0c;
      kept.push(chunk);
    }
    offset = end;
  }
  if (offset !== data.length) return null;
  const body = Buffer.concat(kept);
  const header = Buffer.from(data.subarray(0, 12));
  header.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([header, body]);
};

export const stripImageMetadata = (data: Buffer, type: PetPhotoContentType): Buffer | null =>
  type === 'image/jpeg' ? stripJpeg(data) : type === 'image/png' ? stripPng(data) : stripWebp(data);
