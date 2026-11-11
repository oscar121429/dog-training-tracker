import {
  PET_PHOTO_MAX_BYTES,
  PET_PHOTO_MAX_SOURCE_BYTES,
  PET_PHOTO_MESSAGES,
  PET_PHOTO_OUTPUT_SIZE,
  detectPetPhotoType,
  inspectPetPhoto,
} from '@dog-training/shared';
import { cropRect, type CropState } from './photoCrop';

// Procesamiento de la fotografía en el navegador (Canvas, sin dependencias): validar el archivo elegido,
// cargarlo y generar el JPEG cuadrado final (≤ 512 KB) que se envía al servidor.
//
// La orientación EXIF de las fotos de móvil la aplica el propio navegador al decodificar la imagen
// (`<img>` y `drawImage` la respetan en los navegadores actuales), de modo que el ancho/alto que se
// miden, lo que se ve en el recuadro y lo que se dibuja en el Canvas coinciden. El JPEG final se genera
// desde el Canvas, así que no conserva EXIF (ni la ubicación GPS de la foto original).

export interface SourcePhoto {
  image: HTMLImageElement;
  width: number;
  height: number;
  // URL temporal del archivo (object URL): quien la crea debe llamar a `release` al terminar.
  url: string;
  release: () => void;
}

export type SourceResult = { ok: true; photo: SourcePhoto } | { ok: false; message: string };

// Mensaje de rechazo del archivo elegido, o null si puede abrirse en el recorte. Mira los primeros bytes
// (no el tipo declarado por el navegador ni la extensión).
export const validateSourceFile = async (file: Blob): Promise<string | null> => {
  if (file.size === 0) return PET_PHOTO_MESSAGES.empty;
  if (file.size > PET_PHOTO_MAX_SOURCE_BYTES) {
    return 'La fotografía es demasiado grande (máximo 25 MB). Prueba con otra.';
  }
  const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  return detectPetPhotoType(head) === null ? PET_PHOTO_MESSAGES.unsupported_type : null;
};

const decodeImage = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('decode'));
    image.src = url;
  });

// Valida y carga el archivo elegido. Si falla, devuelve un mensaje comprensible (y no deja ninguna URL
// temporal sin revocar).
export const loadSourcePhoto = async (file: Blob): Promise<SourceResult> => {
  const problem = await validateSourceFile(file);
  if (problem !== null) return { ok: false, message: problem };
  const url = URL.createObjectURL(file);
  const release = () => URL.revokeObjectURL(url);
  try {
    const image = await decodeImage(url);
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (width < 1 || height < 1) throw new Error('empty');
    return { ok: true, photo: { image, width, height, url, release } };
  } catch {
    release();
    return { ok: false, message: PET_PHOTO_MESSAGES.unreadable };
  }
};

// Calidades JPEG que se prueban, de más a menos. Con 512×512 la primera suele bastar (≈ 40–120 KB).
export const JPEG_QUALITIES = [0.88, 0.8, 0.72, 0.64, 0.55, 0.45] as const;
// Si ni con la calidad mínima cabe, se reduce el lado (y se vuelve a probar).
const FALLBACK_SIDES = [448, 384, 320, 256] as const;

export interface CanvasLike {
  width: number;
  height: number;
  getContext: (kind: '2d') => CanvasRenderingContext2D | null;
  toBlob: (callback: (blob: Blob | null) => void, type: string, quality?: number) => void;
}

const toBlob = (canvas: CanvasLike, quality: number): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));

export class PhotoProcessingError extends Error {
  constructor(readonly reason: 'processing_failed' | 'too_large') {
    super(reason);
  }
}

export interface RenderOptions {
  // Para pruebas: crea el lienzo (por defecto, un <canvas> del documento).
  createCanvas?: () => CanvasLike;
  size?: number;
}

// Genera el JPEG cuadrado del encuadre elegido. Rellena de blanco antes de dibujar (los PNG/WebP con
// transparencia no deben acabar en negro). Lanza PhotoProcessingError si no se puede.
export const renderCroppedPhoto = async (
  source: Pick<SourcePhoto, 'image' | 'width' | 'height'>,
  crop: CropState,
  options: RenderOptions = {},
): Promise<Blob> => {
  const createCanvas =
    options.createCanvas ?? (() => document.createElement('canvas') as unknown as CanvasLike);
  const rect = cropRect(crop, source.width, source.height);
  const first = options.size ?? PET_PHOTO_OUTPUT_SIZE;
  const sides = [first, ...FALLBACK_SIDES.filter((side) => side < first)];

  for (const side of sides) {
    const canvas = createCanvas();
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext('2d');
    if (context === null) throw new PhotoProcessingError('processing_failed');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, side, side);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source.image, rect.sx, rect.sy, rect.size, rect.size, 0, 0, side, side);

    for (const quality of JPEG_QUALITIES) {
      const blob = await toBlob(canvas, quality);
      // Sin `toBlob` útil (lienzo demasiado grande, memoria...) o con un tipo que no es JPEG.
      if (blob === null || blob.type !== 'image/jpeg')
        throw new PhotoProcessingError('processing_failed');
      if (blob.size <= PET_PHOTO_MAX_BYTES) return blob;
    }
  }
  throw new PhotoProcessingError('too_large');
};

// Comprobación final del resultado con las MISMAS reglas que aplica el servidor. Devuelve el mensaje de
// error o null.
export const checkProcessedPhoto = async (blob: Blob): Promise<string | null> => {
  const result = inspectPetPhoto(new Uint8Array(await blob.arrayBuffer()));
  return result.ok ? null : PET_PHOTO_MESSAGES[result.reason];
};

export const processingErrorMessage = (error: unknown): string =>
  error instanceof PhotoProcessingError && error.reason === 'too_large'
    ? PET_PHOTO_MESSAGES.too_large
    : PET_PHOTO_MESSAGES.processing_failed;
