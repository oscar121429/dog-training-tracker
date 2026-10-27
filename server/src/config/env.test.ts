import { describe, expect, it } from 'vitest';
import { DEFAULT_DEV_APP_ORIGIN, LOG_HASH_KEY_MIN_LENGTH, loadEnv } from './env.js';

const base = { DATABASE_URL: 'postgresql://usuario:clave@localhost:5432/base_de_pruebas' };

describe('loadEnv: APP_ORIGIN', () => {
  it('usa http://localhost:5173 por defecto fuera de producción', () => {
    expect(loadEnv({ ...base }).APP_ORIGIN).toBe(DEFAULT_DEV_APP_ORIGIN);
    expect(loadEnv({ ...base, NODE_ENV: 'development' }).APP_ORIGIN).toBe('http://localhost:5173');
    expect(loadEnv({ ...base, NODE_ENV: 'test' }).APP_ORIGIN).toBe('http://localhost:5173');
  });

  it('acepta un origen exacto http o https, con o sin puerto', () => {
    for (const origin of [
      'http://localhost:5173',
      'http://127.0.0.1:3000',
      'https://app.example.com',
      'https://app.example.com:8443',
    ]) {
      expect(loadEnv({ ...base, APP_ORIGIN: origin }).APP_ORIGIN).toBe(origin);
    }
  });

  it.each([
    ['con barra final', 'https://app.example.com/'],
    ['con ruta', 'https://app.example.com/app'],
    ['con consulta', 'https://app.example.com?x=1'],
    ['con credenciales', 'https://usuario:clave@app.example.com'],
    ['con mayúsculas en el host', 'https://App.Example.com'],
    ['con esquema en mayúsculas', 'HTTPS://app.example.com'],
    ['con puerto por defecto explícito', 'https://app.example.com:443'],
    ['de otro esquema', 'ftp://app.example.com'],
    ['sin esquema', 'app.example.com'],
    ['que no es una URL', 'esto no es una URL'],
  ])('rechaza un origen %s', (_name, origin) => {
    expect(() => loadEnv({ ...base, APP_ORIGIN: origin })).toThrow(/APP_ORIGIN/);
  });

  it('es obligatoria en producción', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production' })).toThrow(
      /APP_ORIGIN: es obligatoria en producción/,
    );
  });

  it('en producción exige https', () => {
    expect(() =>
      loadEnv({ ...base, NODE_ENV: 'production', APP_ORIGIN: 'http://app.example.com' }),
    ).toThrow(/APP_ORIGIN: debe usar https en producción/);
    expect(
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        APP_ORIGIN: 'https://app.example.com',
        LOG_HASH_KEY: 'k'.repeat(32),
      }).APP_ORIGIN,
    ).toBe('https://app.example.com');
  });

  it('una cadena vacía no se acepta como valor', () => {
    expect(() => loadEnv({ ...base, APP_ORIGIN: '' })).toThrow(/APP_ORIGIN/);
  });

  it('los mensajes de error nombran la variable pero nunca muestran su valor', () => {
    const secretLooking = 'https://usuario:clave-secreta-123@host-privado.interno/ruta';
    let message = '';
    try {
      loadEnv({ ...base, APP_ORIGIN: secretLooking });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('APP_ORIGIN');
    expect(message).not.toContain('clave-secreta-123');
    expect(message).not.toContain('host-privado.interno');
  });

  it('mantiene el resto de variables y sus valores por defecto', () => {
    expect(loadEnv({ ...base })).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      DATABASE_URL: base.DATABASE_URL,
    });
  });
});

describe('loadEnv: TRUST_PROXY', () => {
  it('es false por defecto, también si se indica "false"', () => {
    expect(loadEnv({ ...base }).TRUST_PROXY).toBe(false);
    expect(loadEnv({ ...base, TRUST_PROXY: 'false' }).TRUST_PROXY).toBe(false);
  });

  it('admite un número de saltos de proxy de 1 a 10', () => {
    for (let hops = 1; hops <= 10; hops += 1) {
      expect(loadEnv({ ...base, TRUST_PROXY: String(hops) }).TRUST_PROXY).toBe(hops);
    }
  });

  it.each([
    'true',
    'TRUE',
    'True',
    '0',
    '11',
    '100',
    '-1',
    '1.5',
    '01',
    ' 1',
    '1 ',
    '',
    'si',
    'loopback',
    '1,2',
  ])('rechaza %j (solo "false" o un número de saltos entre 1 y 10)', (value) => {
    expect(() => loadEnv({ ...base, TRUST_PROXY: value })).toThrow(/TRUST_PROXY/);
  });

  it('el mensaje de error nombra la variable pero no repite el valor', () => {
    let message = '';
    try {
      loadEnv({ ...base, TRUST_PROXY: 'valor-raro-xyz' });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('TRUST_PROXY');
    expect(message).not.toContain('valor-raro-xyz');
  });
});

describe('loadEnv: LOG_HASH_KEY', () => {
  const key = 'k'.repeat(LOG_HASH_KEY_MIN_LENGTH);

  it('acepta una clave de al menos 32 caracteres y la conserva', () => {
    expect(loadEnv({ ...base, LOG_HASH_KEY: key }).LOG_HASH_KEY).toBe(key);
    const long = 'a'.repeat(100);
    expect(loadEnv({ ...base, LOG_HASH_KEY: long }).LOG_HASH_KEY).toBe(long);
  });

  it('fuera de producción, sin clave genera una efímera de 64 caracteres hexadecimales, distinta cada vez', () => {
    const first = loadEnv({ ...base }).LOG_HASH_KEY;
    const second = loadEnv({ ...base, NODE_ENV: 'test' }).LOG_HASH_KEY;
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toBe(second);
  });

  it('rechaza una clave demasiado corta, también la vacía', () => {
    expect(() => loadEnv({ ...base, LOG_HASH_KEY: 'k'.repeat(31) })).toThrow(/LOG_HASH_KEY/);
    expect(() => loadEnv({ ...base, LOG_HASH_KEY: '' })).toThrow(/LOG_HASH_KEY/);
  });

  it('es obligatoria en producción', () => {
    const production = { ...base, NODE_ENV: 'production', APP_ORIGIN: 'https://app.example.com' };
    expect(() => loadEnv(production)).toThrow(/LOG_HASH_KEY: es obligatoria en producción/);
    expect(loadEnv({ ...production, LOG_HASH_KEY: key }).LOG_HASH_KEY).toBe(key);
  });

  it('los mensajes de error nunca muestran el valor de la clave', () => {
    const shortSecret = 'clave-secreta-corta';
    let message = '';
    try {
      loadEnv({ ...base, LOG_HASH_KEY: shortSecret });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('LOG_HASH_KEY');
    expect(message).not.toContain(shortSecret);
  });
});
