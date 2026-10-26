import { hash } from '@node-rs/argon2';
import { describe, expect, it } from 'vitest';
import { ARGON2_PARAMS, hashPassword, needsRehash, verifyPassword } from './passwordHasher.js';

const password = 'una-clave-larga-123';

// Valores numéricos de los `const enum` de la biblioteca (no se pueden importar con isolatedModules).
const Algorithm = { Argon2d: 0, Argon2i: 1, Argon2id: 2 } as const;
const Version = { V0x10: 0, V0x13: 1 } as const;

// Hashes con parámetros mínimos: se generan al instante y sirven para probar needsRehash.
const weakHash = (options: Parameters<typeof hash>[1] = {}): Promise<string> =>
  hash(password, {
    algorithm: Algorithm.Argon2id,
    version: Version.V0x13,
    memoryCost: 8,
    timeCost: 1,
    parallelism: 1,
    ...options,
  });

describe('parámetros de Argon2id', () => {
  it('son explícitos y coinciden con los documentados (64 MiB, 3 pasadas, 1 hilo)', () => {
    expect(ARGON2_PARAMS).toEqual({
      algorithm: Algorithm.Argon2id,
      version: Version.V0x13,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
      outputLen: 32,
    });
  });
});

describe('valores numéricos de la biblioteca', () => {
  it('corresponden a los algoritmos y versiones esperados (según el encabezado PHC)', async () => {
    expect(await weakHash({ algorithm: Algorithm.Argon2d })).toMatch(/^\$argon2d\$v=19\$/);
    expect(await weakHash({ algorithm: Algorithm.Argon2i })).toMatch(/^\$argon2i\$v=19\$/);
    expect(await weakHash({ algorithm: Algorithm.Argon2id })).toMatch(/^\$argon2id\$v=19\$/);
    expect(await weakHash({ version: Version.V0x10 })).toMatch(/^\$argon2id\$v=16\$/);
    expect(await weakHash({ version: Version.V0x13 })).toMatch(/^\$argon2id\$v=19\$/);
  });
});

describe('hashPassword', () => {
  it('genera un hash PHC Argon2id v19 con los parámetros de la política', async () => {
    const stored = await hashPassword(password);
    expect(stored.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
  });

  it('no contiene la contraseña en claro', async () => {
    const stored = await hashPassword(password);
    expect(stored).not.toContain(password);
  });

  it('usa una sal distinta en cada llamada, pero ambos hashes verifican', async () => {
    const [first, second] = await Promise.all([hashPassword(password), hashPassword(password)]);
    expect(first).not.toBe(second);
    expect(await verifyPassword(first, password)).toBe(true);
    expect(await verifyPassword(second, password)).toBe(true);
  });

  it('es asíncrono (devuelve una promesa)', async () => {
    const result = hashPassword(password);
    expect(result).toBeInstanceOf(Promise);
    await result;
  });

  it('admite contraseñas de 128 caracteres Unicode', async () => {
    const long = '🐶'.repeat(128);
    expect(await verifyPassword(await hashPassword(long), long)).toBe(true);
  });
});

describe('verifyPassword', () => {
  it('acepta la contraseña correcta y rechaza la incorrecta', async () => {
    const stored = await hashPassword(password);
    expect(await verifyPassword(stored, password)).toBe(true);
    expect(await verifyPassword(stored, `${password}x`)).toBe(false);
    expect(await verifyPassword(stored, '')).toBe(false);
  });

  it('distingue mayúsculas y espacios: no recorta ni cambia la contraseña', async () => {
    const stored = await hashPassword(password);
    expect(await verifyPassword(stored, password.toUpperCase())).toBe(false);
    expect(await verifyPassword(stored, ` ${password}`)).toBe(false);
    expect(await verifyPassword(stored, `${password} `)).toBe(false);
  });

  it('no normaliza Unicode: la forma NFC y la NFD son contraseñas distintas', async () => {
    const composed = 'café-largo-123'.normalize('NFC');
    const decomposed = composed.normalize('NFD');
    expect(composed).not.toBe(decomposed);
    const stored = await hashPassword(composed);
    expect(await verifyPassword(stored, composed)).toBe(true);
    expect(await verifyPassword(stored, decomposed)).toBe(false);
  });

  it('verifica hashes generados con otros parámetros (los lleva el propio hash)', async () => {
    expect(await verifyPassword(await weakHash(), password)).toBe(true);
  });

  it.each([
    ['vacío', ''],
    ['texto cualquiera', 'esto-no-es-un-hash'],
    ['solo el prefijo', '$argon2id$'],
    ['sin sal ni hash', '$argon2id$v=19$m=65536,t=3,p=1$'],
    ['parámetros ilegibles', '$argon2id$v=19$m=x,t=y,p=z$c2FsdHNhbHQ$aGFzaGhhc2g'],
    ['cuerpo corrupto', '$argon2id$v=19$m=65536,t=3,p=1$%%%%%%%%$%%%%%%%%'],
    [
      'formato de otro algoritmo (bcrypt)',
      '$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    ],
  ])('devuelve false sin lanzar con un hash mal formado: %s', async (_name, malformed) => {
    await expect(verifyPassword(malformed, password)).resolves.toBe(false);
  });

  it('devuelve false si el hash almacenado se ha truncado', async () => {
    const stored = await hashPassword(password);
    expect(await verifyPassword(stored.slice(0, -10), password)).toBe(false);
  });
});

describe('needsRehash', () => {
  it('es false para un hash generado con la política actual', async () => {
    expect(needsRehash(await hashPassword(password))).toBe(false);
  });

  it('es true para un hash con los parámetros anteriores (19 MiB, 2 pasadas), que sigue siendo válido', async () => {
    const legacy = await hash(password, {
      algorithm: Algorithm.Argon2id,
      version: Version.V0x13,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
      outputLen: 32,
    });
    expect(legacy.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);
    expect(needsRehash(legacy)).toBe(true);
    // No se invalida: verifica con los parámetros que lleva el propio hash.
    expect(await verifyPassword(legacy, password)).toBe(true);
    expect(await verifyPassword(legacy, `${password}x`)).toBe(false);
  });

  it('es true si cambia la memoria', async () => {
    expect(needsRehash(await weakHash({ memoryCost: ARGON2_PARAMS.memoryCost - 1 }))).toBe(true);
    expect(needsRehash(await weakHash({ memoryCost: ARGON2_PARAMS.memoryCost + 1 }))).toBe(true);
  });

  it('es true si cambian las pasadas', async () => {
    const memoryCost = ARGON2_PARAMS.memoryCost;
    expect(needsRehash(await weakHash({ memoryCost, timeCost: ARGON2_PARAMS.timeCost - 1 }))).toBe(
      true,
    );
    expect(needsRehash(await weakHash({ memoryCost, timeCost: ARGON2_PARAMS.timeCost + 1 }))).toBe(
      true,
    );
  });

  it('es false para un hash con exactamente los parámetros actuales, generado fuera de hashPassword', async () => {
    const external = await hash(password, ARGON2_PARAMS);
    expect(needsRehash(external)).toBe(false);
  });

  it('es true si cambia el paralelismo', async () => {
    expect(needsRehash(await weakHash({ memoryCost: 64, parallelism: 2 }))).toBe(true);
  });

  it('es true si cambia la longitud de salida', async () => {
    expect(needsRehash(await weakHash({ outputLen: 16 }))).toBe(true);
  });

  it('es true si el algoritmo no es Argon2id', async () => {
    expect(needsRehash(await weakHash({ algorithm: Algorithm.Argon2i }))).toBe(true);
    expect(needsRehash(await weakHash({ algorithm: Algorithm.Argon2d }))).toBe(true);
  });

  it('es true si la versión de Argon2 es antigua', async () => {
    expect(needsRehash(await weakHash({ version: Version.V0x10 }))).toBe(true);
  });

  it.each(['', 'esto-no-es-un-hash', '$argon2id$', '$2b$12$abcdefghijklmnopqrstuu'])(
    'es true si el hash no se puede interpretar: %j',
    (malformed) => {
      expect(needsRehash(malformed)).toBe(true);
    },
  );
});
