import { z } from 'zod';

// Fotografía de perfil de una mascota: reglas y validación del CONTENIDO real del archivo. Las usan el
// cliente (antes de abrir el recorte y tras generar el resultado) y el servidor (al recibirlo): nunca se
// confía en el tipo MIME declarado, se mira la cabecera binaria.

export const PET_PHOTO_MAX_BYTES = 512 * 1024;
// Tamaño de salida del recorte (lado, en píxeles). La imagen final es siempre cuadrada.
export const PET_PHOTO_OUTPUT_SIZE = 512;
export const PET_PHOTO_MIN_SIDE = 64;
export const PET_PHOTO_MAX_SIDE = 1024;
// Tope de la fotografía ORIGINAL que se acepta abrir en el recorte (las de móvil rondan 2–8 MB).
export const PET_PHOTO_MAX_SOURCE_BYTES = 25 * 1024 * 1024;

export const PET_PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type PetPhotoContentType = (typeof PET_PHOTO_CONTENT_TYPES)[number];

export const isPetPhotoContentType = (value: string): value is PetPhotoContentType =>
  (PET_PHOTO_CONTENT_TYPES as readonly string[]).includes(value);

export type PetPhotoRejection =
  'empty' | 'too_large' | 'unsupported_type' | 'unreadable' | 'bad_dimensions' | 'not_square';

export const PET_PHOTO_MESSAGES: Record<PetPhotoRejection | 'processing_failed', string> = {
  empty: 'El archivo está vacío.',
  too_large: 'La fotografía es demasiado grande. Prueba con otra o con una de menor tamaño.',
  unsupported_type: 'Formato no admitido. Usa una imagen JPEG, PNG o WebP.',
  unreadable: 'No hemos podido leer la imagen. Puede estar dañada; prueba con otra.',
  bad_dimensions: 'La imagen es demasiado pequeña o demasiado grande.',
  not_square: 'La fotografía debe ser cuadrada.',
  processing_failed: 'No hemos podido preparar la fotografía. Prueba con otra imagen.',
};

// Tipo real según los primeros bytes (firma del formato), o null si no es JPEG, PNG ni WebP.
export const detectPetPhotoType = (bytes: Uint8Array): PetPhotoContentType | null => {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((value, index) => bytes[index] === value)) return 'image/png';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return 'image/webp';
  }
  return null;
};

const ascii = (bytes: Uint8Array, start: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(start, start + length));

const u16be = (b: Uint8Array, i: number): number => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const u16le = (b: Uint8Array, i: number): number => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const u32be = (b: Uint8Array, i: number): number =>
  (((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>> 0;

export interface ImageSize {
  width: number;
  height: number;
}

const pngSize = (bytes: Uint8Array): ImageSize | null => {
  if (bytes.length < 24 || ascii(bytes, 12, 4) !== 'IHDR') return null;
  return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
};

const jpegSize = (bytes: Uint8Array): ImageSize | null => {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    let marker = bytes[offset + 1] ?? 0;
    // Relleno 0xFF entre segmentos.
    while (marker === 0xff && offset + 2 < bytes.length) {
      offset += 1;
      marker = bytes[offset + 1] ?? 0;
    }
    // Marcadores sin longitud (TEM, RSTn, SOI): se saltan. EOI o SOS sin SOF antes: no hay tamaño.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = u16be(bytes, offset + 2);
    if (length < 2) return null;
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (offset + 9 > bytes.length) return null;
      return { height: u16be(bytes, offset + 5), width: u16be(bytes, offset + 7) };
    }
    offset += 2 + length;
  }
  return null;
};

const webpSize = (bytes: Uint8Array): ImageSize | null => {
  const kind = ascii(bytes, 12, 4);
  if (kind === 'VP8 ') {
    if (bytes.length < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return null;
    }
    return { width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
  }
  if (kind === 'VP8L') {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return null;
    const [b0, b1, b2, b3] = [bytes[21] ?? 0, bytes[22] ?? 0, bytes[23] ?? 0, bytes[24] ?? 0];
    return {
      width: 1 + (b0 | ((b1 & 0x3f) << 8)),
      height: 1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10)),
    };
  }
  if (kind === 'VP8X') {
    if (bytes.length < 30) return null;
    const w = (bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16);
    const h = (bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16);
    return { width: w + 1, height: h + 1 };
  }
  return null;
};

export const readPetPhotoSize = (bytes: Uint8Array, type: PetPhotoContentType): ImageSize | null =>
  type === 'image/png' ? pngSize(bytes) : type === 'image/jpeg' ? jpegSize(bytes) : webpSize(bytes);

export type PetPhotoInspection =
  | { ok: true; contentType: PetPhotoContentType; width: number; height: number; byteSize: number }
  | { ok: false; reason: PetPhotoRejection };

// Valida un archivo YA procesado (el resultado del recorte, o lo que recibe el servidor): tamaño,
// formato real, dimensiones legibles dentro de rango y cuadrado.
export const inspectPetPhoto = (bytes: Uint8Array): PetPhotoInspection => {
  if (bytes.length === 0) return { ok: false, reason: 'empty' };
  if (bytes.length > PET_PHOTO_MAX_BYTES) return { ok: false, reason: 'too_large' };
  const contentType = detectPetPhotoType(bytes);
  if (contentType === null) return { ok: false, reason: 'unsupported_type' };
  const size = readPetPhotoSize(bytes, contentType);
  if (size === null) return { ok: false, reason: 'unreadable' };
  const { width, height } = size;
  const inRange = (side: number) => side >= PET_PHOTO_MIN_SIDE && side <= PET_PHOTO_MAX_SIDE;
  if (!inRange(width) || !inRange(height)) return { ok: false, reason: 'bad_dimensions' };
  if (width !== height) return { ok: false, reason: 'not_square' };
  return { ok: true, contentType, width, height, byteSize: bytes.length };
};

// Respuesta de PUT /api/pets/:petId/photo: la URL (con su versión) de la fotografía guardada.
export const petPhotoUploadResponseSchema = z.strictObject({ photoUrl: z.string().min(1) });
export type PetPhotoUploadResponse = z.infer<typeof petPhotoUploadResponseSchema>;
