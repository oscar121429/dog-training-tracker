import { PET_PHOTO_MAX_BYTES, PET_PHOTO_MAX_SOURCE_BYTES } from '@dog-training/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  PhotoProcessingError,
  checkProcessedPhoto,
  processingErrorMessage,
  renderCroppedPhoto,
  validateSourceFile,
  type CanvasLike,
} from './photoProcess';
import { initialCrop } from './photoCrop';

// Procesamiento de la fotografía en el cliente (validación del archivo y recorte con Canvas). El Canvas
// real no existe en las pruebas: se sustituye por uno simulado que registra lo que se dibuja y devuelve
// tamaños de archivo controlados.

const bytes = (...values: number[]) => new Blob([new Uint8Array(values)]);
const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0];
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEBP_HEAD = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];

describe('validateSourceFile: formatos', () => {
  it('admite JPEG, PNG y WebP por su contenido real', async () => {
    for (const head of [JPEG_HEAD, PNG_HEAD, WEBP_HEAD]) {
      expect(await validateSourceFile(bytes(...head))).toBeNull();
    }
  });

  it('rechaza GIF, SVG y HEIC con un mensaje comprensible, aunque el nombre o tipo digan otra cosa', async () => {
    const gif = new File([new TextEncoder().encode('GIF89a....')], 'foto.jpg', {
      type: 'image/jpeg',
    });
    const svg = new File(['<svg></svg>'], 'foto.png', { type: 'image/png' });
    const heic = new File(
      [new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])],
      'foto.heic',
    );
    for (const file of [gif, svg, heic]) {
      expect(await validateSourceFile(file)).toBe(
        'Formato no admitido. Usa una imagen JPEG, PNG o WebP.',
      );
    }
  });

  it('un archivo vacío se rechaza', async () => {
    expect(await validateSourceFile(new Blob([]))).toContain('vacío');
  });
});

describe('validateSourceFile: tamaño', () => {
  it('rechaza originales de más de 25 MB sin leerlos', async () => {
    const huge = { size: PET_PHOTO_MAX_SOURCE_BYTES + 1, slice: vi.fn() } as unknown as Blob;
    expect(await validateSourceFile(huge)).toContain('25 MB');
    expect((huge.slice as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
  });
});

// ---- Canvas simulado ----

interface FakeCanvas extends CanvasLike {
  draws: number[][];
  fills: number;
}

const fakeCanvasFactory = (sizeFor: (side: number, quality: number) => number | null) => {
  const canvases: FakeCanvas[] = [];
  const createCanvas = (): CanvasLike => {
    const canvas: FakeCanvas = {
      width: 0,
      height: 0,
      draws: [],
      fills: 0,
      getContext: () =>
        ({
          fillRect: () => {
            canvas.fills += 1;
          },
          drawImage: (...args: unknown[]) => canvas.draws.push(args.slice(1) as number[]),
        }) as unknown as CanvasRenderingContext2D,
      toBlob: (callback, type, quality = 1) => {
        const size = sizeFor(canvas.width, quality);
        callback(size === null ? null : new Blob([new Uint8Array(size)], { type }));
      },
    };
    canvases.push(canvas);
    return canvas;
  };
  return { createCanvas, canvases };
};

const source = { image: {} as HTMLImageElement, width: 4000, height: 3000 };

describe('renderCroppedPhoto', () => {
  it('dibuja SOLO el encuadre elegido (cuadrado) en un lienzo de 512×512 y devuelve un JPEG', async () => {
    const { createCanvas, canvases } = fakeCanvasFactory(() => 50_000);
    const blob = await renderCroppedPhoto(
      source,
      { cx: 1500, cy: 1500, zoom: 2 },
      { createCanvas },
    );
    expect(blob.type).toBe('image/jpeg');
    expect(blob.size).toBe(50_000);
    const canvas = canvases[0]!;
    expect([canvas.width, canvas.height]).toEqual([512, 512]);
    // Zona de origen: cuadrado de 1500 px centrado en (1500, 1500) → (750, 750).
    expect(canvas.draws[0]).toEqual([750, 750, 1500, 1500, 0, 0, 512, 512]);
    // Fondo blanco antes de dibujar (PNG/WebP con transparencia).
    expect(canvas.fills).toBe(1);
  });

  it('no recorta automáticamente el centro: usa el encuadre recibido', async () => {
    const { createCanvas, canvases } = fakeCanvasFactory(() => 1000);
    await renderCroppedPhoto(source, initialCrop(4000, 3000), { createCanvas });
    expect(canvases[0]!.draws[0]![0]).toBe(500);
    await renderCroppedPhoto(source, { cx: 1500, cy: 1500, zoom: 1 }, { createCanvas });
    expect(canvases[1]!.draws[0]![0]).toBe(0);
  });

  it('si la primera calidad no cabe en 512 KB, baja la calidad hasta que cabe', async () => {
    const { createCanvas } = fakeCanvasFactory((_side, quality) =>
      quality > 0.7 ? PET_PHOTO_MAX_BYTES + 1 : PET_PHOTO_MAX_BYTES - 1,
    );
    const blob = await renderCroppedPhoto(source, initialCrop(4000, 3000), { createCanvas });
    expect(blob.size).toBe(PET_PHOTO_MAX_BYTES - 1);
  });

  it('si ni con la calidad mínima cabe, reduce el lado del lienzo', async () => {
    const { createCanvas, canvases } = fakeCanvasFactory((side) =>
      side > 400 ? PET_PHOTO_MAX_BYTES + 10 : 100_000,
    );
    const blob = await renderCroppedPhoto(source, initialCrop(4000, 3000), { createCanvas });
    expect(blob.size).toBe(100_000);
    expect(canvases.map((canvas) => canvas.width)).toEqual([512, 448, 384]);
  });

  it('si nada cabe, falla con «demasiado grande»', async () => {
    const { createCanvas } = fakeCanvasFactory(() => PET_PHOTO_MAX_BYTES + 1);
    await expect(
      renderCroppedPhoto(source, initialCrop(4000, 3000), { createCanvas }),
    ).rejects.toMatchObject({ reason: 'too_large' });
  });

  it('si el navegador no puede generar el archivo (toBlob devuelve null), falla de forma controlada', async () => {
    const { createCanvas } = fakeCanvasFactory(() => null);
    const error = await renderCroppedPhoto(source, initialCrop(4000, 3000), { createCanvas }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(PhotoProcessingError);
    expect(processingErrorMessage(error)).toContain('No hemos podido preparar');
  });

  it('sin contexto 2D falla de forma controlada', async () => {
    const createCanvas = () =>
      ({ width: 0, height: 0, getContext: () => null, toBlob: () => {} }) as CanvasLike;
    await expect(
      renderCroppedPhoto(source, initialCrop(4000, 3000), { createCanvas }),
    ).rejects.toMatchObject({ reason: 'processing_failed' });
  });

  it('mensajes: demasiado grande y genérico', () => {
    expect(processingErrorMessage(new PhotoProcessingError('too_large'))).toContain(
      'demasiado grande',
    );
    expect(processingErrorMessage(new Error('x'))).toContain('No hemos podido preparar');
  });
});

describe('checkProcessedPhoto: las mismas reglas que el servidor', () => {
  const be16 = (value: number) => [(value >> 8) & 0xff, value & 0xff];
  const jpeg = (side: number) =>
    new Blob([
      new Uint8Array([
        0xff,
        0xd8,
        0xff,
        0xc0,
        ...be16(17),
        8,
        ...be16(side),
        ...be16(side),
        3,
        1,
        0x22,
        0,
        2,
        0x11,
        1,
        3,
        0x11,
        1,
      ]),
    ]);

  it('acepta un JPEG cuadrado de 512', async () => {
    expect(await checkProcessedPhoto(jpeg(512))).toBeNull();
  });

  it('rechaza lo que el servidor rechazaría (no cuadrada, no imagen)', async () => {
    expect(await checkProcessedPhoto(new Blob(['hola']))).toContain('Formato no admitido');
    expect(await checkProcessedPhoto(jpeg(10))).toContain('demasiado pequeña');
  });
});
