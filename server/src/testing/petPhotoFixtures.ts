// Imágenes sintéticas mínimas para las pruebas de fotografías: solo llevan las cabeceras que lee
// inspectPetPhoto (formato y dimensiones), no son imágenes que un navegador pueda dibujar.

const be16 = (value: number) => [(value >> 8) & 0xff, value & 0xff];
const be32 = (value: number) => [
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
];
const text = (value: string) => [...value].map((char) => char.charCodeAt(0));

// Rellena con ceros hasta `size` bytes (para probar el límite de tamaño).
const padded = (bytes: number[], size?: number): Buffer => {
  const buffer = Buffer.from(bytes);
  return size !== undefined && size > buffer.length
    ? Buffer.concat([buffer, Buffer.alloc(size - buffer.length)])
    : buffer;
};

export const pngImage = (width: number, height = width, size?: number): Buffer =>
  padded(
    [
      ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      ...be32(13),
      ...text('IHDR'),
      ...be32(width),
      ...be32(height),
      ...[8, 2, 0, 0, 0],
      ...[0, 0, 0, 0],
    ],
    size,
  );

export const jpegImage = (width: number, height = width, size?: number): Buffer =>
  padded(
    [
      ...[0xff, 0xd8],
      // APP0 (JFIF): se salta al buscar el SOF.
      ...[0xff, 0xe0, ...be16(16), ...text('JFIF'), 0, 1, 1, 0, ...be16(1), ...be16(1), 0, 0],
      // SOF0: precisión, alto, ancho y 3 componentes.
      ...[0xff, 0xc0, ...be16(17), 8, ...be16(height), ...be16(width), 3],
      ...[1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1],
      ...[0xff, 0xda, ...be16(2)],
    ],
    size,
  );

export const webpImage = (
  width: number,
  height = width,
  kind: 'VP8 ' | 'VP8L' | 'VP8X' = 'VP8L',
  size?: number,
): Buffer => {
  const header = [...text('RIFF'), ...be32(0), ...text('WEBP'), ...text(kind), 0, 0, 0, 0];
  const w = width - 1;
  const h = height - 1;
  let body: number[];
  if (kind === 'VP8L') {
    body = [
      0x2f,
      w & 0xff,
      ((w >> 8) & 0x3f) | ((h & 0x03) << 6),
      (h >> 2) & 0xff,
      (h >> 10) & 0x0f,
    ];
  } else if (kind === 'VP8 ') {
    body = [0, 0, 0, 0x9d, 0x01, 0x2a, width & 0xff, (width >> 8) & 0x3f];
    body.push(height & 0xff, (height >> 8) & 0x3f);
  } else {
    body = [0, 0, 0, 0, w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff];
    body.push(h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff);
  }
  return padded([...header, ...body], size);
};
