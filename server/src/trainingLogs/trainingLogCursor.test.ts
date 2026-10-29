import { describe, expect, it } from 'vitest';
import { decodeTrainingLogCursor, encodeTrainingLogCursor } from './trainingLogCursor.js';

const CURSOR = {
  trainedOn: '2026-10-29',
  createdAt: '2026-10-29T10:15:30.123456Z',
  id: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
};

const b64 = (value: unknown): string =>
  Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

describe('cursor del historial', () => {
  it('se codifica y decodifica sin perder los microsegundos', () => {
    const encoded = encodeTrainingLogCursor(CURSOR);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeTrainingLogCursor(encoded)).toEqual(CURSOR);
  });

  it.each([
    ['texto que no es base64url', '%%%'],
    ['JSON mal formado', b64('{no es json')],
    ['no es un objeto', b64('[1,2]')],
    ['falta un campo', b64({ d: '2026-10-29', i: CURSOR.id })],
    ['fecha inexistente', b64({ d: '2026-02-30', c: CURSOR.createdAt, i: CURSOR.id })],
    [
      'marca temporal sin microsegundos',
      b64({ d: '2026-10-29', c: '2026-10-29T10:00:00Z', i: CURSOR.id }),
    ],
    [
      'identificador que no es UUID',
      b64({ d: '2026-10-29', c: CURSOR.createdAt, i: "1' OR '1'='1" }),
    ],
    ['campo extra', b64({ d: '2026-10-29', c: CURSOR.createdAt, i: CURSOR.id, x: 1 })],
    ['vacío', ''],
  ])('rechaza un cursor manipulado: %s', (_name, value) => {
    expect(decodeTrainingLogCursor(value)).toBeNull();
  });
});
