import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  VERIFICATION_TOKEN_BYTES,
  generateVerificationToken,
  hashVerificationToken,
  isValidVerificationToken,
} from './verificationTokens.js';

const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;

describe('generateVerificationToken', () => {
  it('son 32 bytes aleatorios en base64url sin relleno (43 caracteres)', () => {
    const token = generateVerificationToken();
    expect(VERIFICATION_TOKEN_BYTES).toBe(32);
    expect(token).toMatch(BASE64URL_43);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(isValidVerificationToken(token)).toBe(true);
  });

  it('no se repite en 5000 generaciones', () => {
    const tokens = new Set(Array.from({ length: 5000 }, () => generateVerificationToken()));
    expect(tokens.size).toBe(5000);
  });

  it('tiene entropía plausible: los bits están equilibrados', () => {
    const samples = 2000;
    let ones = 0;
    for (let i = 0; i < samples; i += 1) {
      for (const byte of Buffer.from(generateVerificationToken(), 'base64url')) {
        for (let bit = 0; bit < 8; bit += 1) ones += (byte >> bit) & 1;
      }
    }
    // Binomial(n = 512000, p = 0,5): desviación típica ≈ 358; se tolera más de 5 sigmas.
    expect(Math.abs(ones - (samples * 32 * 8) / 2)).toBeLessThan(2000);
  });
});

describe('isValidVerificationToken', () => {
  it('acepta la codificación canónica de 32 bytes', () => {
    expect(isValidVerificationToken('A'.repeat(43))).toBe(true);
    expect(isValidVerificationToken(Buffer.alloc(32, 0xff).toString('base64url'))).toBe(true);
  });

  it.each([
    ['vacío', ''],
    ['demasiado corto', 'A'.repeat(42)],
    ['demasiado largo', 'A'.repeat(44)],
    ['con relleno =', `${'A'.repeat(42)}=`],
    ['con +', `${'A'.repeat(42)}+`],
    ['con /', `${'A'.repeat(42)}/`],
    ['con espacio', `${'A'.repeat(42)} `],
    ['con salto de línea', `${'A'.repeat(42)}\n`],
    ['con carácter Unicode', `${'A'.repeat(42)}ñ`],
    ['no canónico (bits sobrantes)', `${'A'.repeat(42)}B`],
  ])('rechaza %s', (_name, value) => {
    expect(isValidVerificationToken(value)).toBe(false);
  });

  it('rechaza valores que no son texto', () => {
    for (const value of [undefined, null, 42, {}, [], ['A'.repeat(43)], Buffer.alloc(32)]) {
      expect(isValidVerificationToken(value)).toBe(false);
    }
  });
});

describe('hashVerificationToken', () => {
  it('es el SHA-256 de los 32 bytes del token (vector conocido)', () => {
    expect(hashVerificationToken('A'.repeat(43)).toString('hex')).toBe(
      '66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925',
    );
  });

  it('devuelve un Buffer de 32 bytes, determinista y distinto para tokens distintos', () => {
    const [a, b] = [generateVerificationToken(), generateVerificationToken()];
    expect(Buffer.isBuffer(hashVerificationToken(a))).toBe(true);
    expect(hashVerificationToken(a)).toHaveLength(32);
    expect(hashVerificationToken(a).equals(hashVerificationToken(a))).toBe(true);
    expect(hashVerificationToken(a).equals(hashVerificationToken(b))).toBe(false);
  });

  it('coincide con calcular el SHA-256 de los bytes decodificados y no revela el token', () => {
    const token = generateVerificationToken();
    const expected = createHash('sha256').update(Buffer.from(token, 'base64url')).digest();
    expect(hashVerificationToken(token).equals(expected)).toBe(true);
    expect(hashVerificationToken(token).equals(Buffer.from(token, 'base64url'))).toBe(false);
  });

  it('lanza TypeError con un token no válido', () => {
    for (const invalid of ['', 'corto', 'A'.repeat(44), `${'A'.repeat(42)}B`]) {
      expect(() => hashVerificationToken(invalid)).toThrow(TypeError);
    }
  });
});
