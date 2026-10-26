import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CSRF_TOKEN_BYTES,
  SESSION_ID_BYTES,
  constantTimeEqual,
  createSessionId,
  csrfTokensMatch,
  generateCsrfToken,
  generateSessionId,
  hashSessionId,
  isValidSessionId,
} from './sessionTokens.js';

const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;

const countOneBits = (data: Buffer): number => {
  let ones = 0;
  for (const byte of data) {
    for (let bit = 0; bit < 8; bit += 1) ones += (byte >> bit) & 1;
  }
  return ones;
};

describe('generateSessionId', () => {
  it('son 32 bytes en base64url sin relleno (43 caracteres)', () => {
    const id = generateSessionId();
    expect(SESSION_ID_BYTES).toBe(32);
    expect(id).toMatch(BASE64URL_43);
    expect(Buffer.from(id, 'base64url')).toHaveLength(32);
    expect(isValidSessionId(id)).toBe(true);
  });

  it('no se repite en 5000 generaciones', () => {
    const ids = new Set(Array.from({ length: 5000 }, () => generateSessionId()));
    expect(ids.size).toBe(5000);
  });

  it('tiene entropía plausible: los bits están equilibrados y no hay bytes constantes', () => {
    const samples = 2000;
    const buffers = Array.from({ length: samples }, () =>
      Buffer.from(generateSessionId(), 'base64url'),
    );
    const totalBits = samples * SESSION_ID_BYTES * 8;
    const ones = buffers.reduce((sum, buffer) => sum + countOneBits(buffer), 0);
    // Binomial(n = 512000, p = 0.5): desviación típica ≈ 358. Se tolera más de 5 sigmas (±2000).
    expect(Math.abs(ones - totalBits / 2)).toBeLessThan(2000);

    // Cada posición de byte toma muchos valores distintos (no hay partes fijas ni contadores).
    for (let position = 0; position < SESSION_ID_BYTES; position += 1) {
      const values = new Set(buffers.map((buffer) => buffer[position]));
      expect(values.size).toBeGreaterThan(200);
    }
  });
});

describe('isValidSessionId', () => {
  it('acepta la codificación canónica de 32 bytes, incluidos los extremos', () => {
    expect(isValidSessionId('A'.repeat(43))).toBe(true);
    expect(isValidSessionId(Buffer.alloc(32, 0xff).toString('base64url'))).toBe(true);
  });

  it.each([
    ['vacío', ''],
    ['demasiado corto', 'A'.repeat(42)],
    ['demasiado largo', 'A'.repeat(44)],
    ['con relleno =', `${'A'.repeat(42)}=`],
    ['carácter base64 estándar +', `${'A'.repeat(42)}+`],
    ['carácter base64 estándar /', `${'A'.repeat(42)}/`],
    ['con espacio', `${'A'.repeat(42)} `],
    ['con salto de línea', `${'A'.repeat(42)}\n`],
    ['con carácter Unicode', `${'A'.repeat(42)}ñ`],
    ['no canónico (bits sobrantes del último carácter)', `${'A'.repeat(42)}B`],
  ])('rechaza %s', (_name, value) => {
    expect(isValidSessionId(value)).toBe(false);
  });

  it('rechaza valores que no son texto', () => {
    for (const value of [undefined, null, 42, {}, [], ['A'.repeat(43)], Buffer.alloc(32)]) {
      expect(isValidSessionId(value)).toBe(false);
    }
  });
});

describe('hashSessionId', () => {
  it('es el SHA-256 de los 32 bytes del identificador (vector conocido)', () => {
    // SHA-256 de 32 bytes a cero.
    expect(hashSessionId('A'.repeat(43)).toString('hex')).toBe(
      '66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925',
    );
  });

  it('devuelve un Buffer de 32 bytes, apto para la columna id_hash', () => {
    const result = hashSessionId(generateSessionId());
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result).toHaveLength(32);
  });

  it('coincide con calcular el SHA-256 de los bytes decodificados', () => {
    const id = generateSessionId();
    const expected = createHash('sha256').update(Buffer.from(id, 'base64url')).digest();
    expect(hashSessionId(id).equals(expected)).toBe(true);
  });

  it('es determinista y distinto para identificadores distintos', () => {
    const [a, b] = [generateSessionId(), generateSessionId()];
    expect(hashSessionId(a).equals(hashSessionId(a))).toBe(true);
    expect(hashSessionId(a).equals(hashSessionId(b))).toBe(false);
  });

  it('el hash no revela el identificador', () => {
    const id = generateSessionId();
    const hash = hashSessionId(id);
    expect(hash.equals(Buffer.from(id, 'base64url'))).toBe(false);
    expect(hash.toString('base64url')).not.toBe(id);
  });

  it('lanza TypeError con un identificador no válido', () => {
    for (const invalid of ['', 'corto', 'A'.repeat(44), `${'A'.repeat(42)}B`]) {
      expect(() => hashSessionId(invalid)).toThrow(TypeError);
    }
  });
});

describe('createSessionId', () => {
  it('devuelve el identificador y su hash coherentes entre sí', () => {
    const { id, idHash } = createSessionId();
    expect(id).toMatch(BASE64URL_43);
    expect(idHash).toHaveLength(32);
    expect(idHash.equals(hashSessionId(id))).toBe(true);
  });
});

describe('token CSRF', () => {
  it('son 32 bytes aleatorios en base64url (43 caracteres) y no se repiten', () => {
    expect(CSRF_TOKEN_BYTES).toBe(32);
    const tokens = new Set(Array.from({ length: 2000 }, () => generateCsrfToken()));
    expect(tokens.size).toBe(2000);
    for (const token of tokens) {
      expect(token).toMatch(BASE64URL_43);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    }
  });
});

describe('constantTimeEqual', () => {
  it('es true solo para cadenas idénticas', () => {
    const token = generateCsrfToken();
    expect(constantTimeEqual(token, token)).toBe(true);
    expect(
      constantTimeEqual(token, `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`),
    ).toBe(false);
  });

  it('no falla con longitudes distintas, vacías ni Unicode', () => {
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
    expect(constantTimeEqual('', 'a')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(true);
    expect(constantTimeEqual('ñandú-🐶', 'ñandú-🐶')).toBe(true);
    expect(constantTimeEqual('ñandú-🐶', 'ñandu-🐶')).toBe(false);
  });
});

describe('csrfTokensMatch', () => {
  it('es true si el token recibido coincide con el esperado', () => {
    const token = generateCsrfToken();
    expect(csrfTokensMatch(token, token)).toBe(true);
  });

  it('es false si no coincide o falta', () => {
    const token = generateCsrfToken();
    expect(csrfTokensMatch(token, generateCsrfToken())).toBe(false);
    expect(csrfTokensMatch(token, '')).toBe(false);
    expect(csrfTokensMatch(token, undefined)).toBe(false);
  });

  it('es false si el valor recibido no es texto', () => {
    const token = generateCsrfToken();
    for (const value of [null, 123, {}, [token], Buffer.from(token)]) {
      expect(csrfTokensMatch(token, value)).toBe(false);
    }
  });
});
