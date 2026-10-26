import { PASSWORD_MIN_LENGTH, newPasswordSchema } from '@dog-training/shared';
import { describe, expect, it } from 'vitest';
import { COMMON_PASSWORDS } from './commonPasswordList.js';
import { isCommonPassword } from './commonPasswords.js';

describe('lista de contraseñas comunes', () => {
  it('no está vacía', () => {
    expect(COMMON_PASSWORDS.length).toBeGreaterThan(0);
  });

  it('no tiene entradas duplicadas', () => {
    expect(new Set(COMMON_PASSWORDS).size).toBe(COMMON_PASSWORDS.length);
  });

  it('solo tiene entradas en minúsculas y sin espacios en los extremos', () => {
    const invalid = COMMON_PASSWORDS.filter(
      (entry) => entry !== entry.toLowerCase() || entry !== entry.trim(),
    );
    expect(invalid).toEqual([]);
  });

  it(`solo tiene entradas de al menos ${PASSWORD_MIN_LENGTH} caracteres (las cortas ya las rechaza el esquema)`, () => {
    const tooShort = COMMON_PASSWORDS.filter(
      (entry) => Array.from(entry).length < PASSWORD_MIN_LENGTH,
    );
    expect(tooShort).toEqual([]);
  });

  it('todas las entradas serían válidas para el esquema de registro (así el rechazo es útil)', () => {
    const rejectedBySchema = COMMON_PASSWORDS.filter(
      (entry) => !newPasswordSchema.safeParse(entry).success,
    );
    expect(rejectedBySchema).toEqual([]);
  });
});

describe('isCommonPassword', () => {
  it('detecta todas las entradas de la lista', () => {
    const missed = COMMON_PASSWORDS.filter((entry) => !isCommonPassword(entry));
    expect(missed).toEqual([]);
  });

  it('no distingue mayúsculas de minúsculas', () => {
    expect(isCommonPassword('Password1234')).toBe(true);
    expect(isCommonPassword('PASSWORDPASSWORD')).toBe(true);
    expect(isCommonPassword('QwertyUiop123')).toBe(true);
    expect(isCommonPassword('CONTRASEÑA123')).toBe(true);
  });

  it('detecta cualquier entrada también en mayúsculas', () => {
    const missed = COMMON_PASSWORDS.filter((entry) => !isCommonPassword(entry.toUpperCase()));
    expect(missed).toEqual([]);
  });

  it('acepta contraseñas que no están en la lista', () => {
    for (const value of ['una-clave-larga-123', 'Tr0ub4dor&3-purple', 'correct horse battery']) {
      expect(isCommonPassword(value)).toBe(false);
    }
  });

  it('solo coincide con la entrada completa, no con prefijos ni sufijos', () => {
    expect(isCommonPassword('password1234x')).toBe(false);
    expect(isCommonPassword('xpassword1234')).toBe(false);
    expect(isCommonPassword('password')).toBe(false);
  });

  it('no recorta espacios: una contraseña con espacios no es la de la lista', () => {
    expect(isCommonPassword(' password1234')).toBe(false);
    expect(isCommonPassword('password1234 ')).toBe(false);
  });

  it('no falla con cadenas vacías ni con emojis', () => {
    expect(isCommonPassword('')).toBe(false);
    expect(isCommonPassword('🐶'.repeat(12))).toBe(false);
  });
});
