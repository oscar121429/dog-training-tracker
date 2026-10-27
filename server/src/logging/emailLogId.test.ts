import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createEmailLogId } from './emailLogId.js';

const KEY_A = 'a'.repeat(32);
const KEY_B = 'b'.repeat(32);

describe('createEmailLogId', () => {
  it('devuelve 16 caracteres hexadecimales', () => {
    expect(createEmailLogId(KEY_A)('ana@example.com')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('es determinista con la misma clave y distinto para correos distintos', () => {
    const id = createEmailLogId(KEY_A);
    expect(id('ana@example.com')).toBe(id('ana@example.com'));
    expect(id('ana@example.com')).not.toBe(id('luis@example.com'));
  });

  it('con otra clave el identificador cambia (rotación de clave)', () => {
    expect(createEmailLogId(KEY_A)('ana@example.com')).not.toBe(
      createEmailLogId(KEY_B)('ana@example.com'),
    );
  });

  it('es insensible a mayúsculas y espacios en los extremos (mismo correo normalizado)', () => {
    const id = createEmailLogId(KEY_A);
    expect(id('  ANA@Example.COM ')).toBe(id('ana@example.com'));
  });

  it('no es un hash sin clave: no coincide con el SHA-256 del correo y no contiene el correo', () => {
    const email = 'ana@example.com';
    const result = createEmailLogId(KEY_A)(email);
    const plainSha = createHash('sha256').update(email).digest('hex');
    expect(plainSha.startsWith(result)).toBe(false);
    expect(result).not.toContain('ana');
    expect(result).not.toContain('example');
  });

  it('rechaza una clave de menos de 32 caracteres sin mostrarla en el error', () => {
    let message = '';
    try {
      createEmailLogId('clave-corta-secreta');
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('LOG_HASH_KEY');
    expect(message).not.toContain('clave-corta-secreta');
  });
});
