import { describe, expect, it } from 'vitest';
import { DEFAULT_DEV_APP_ORIGIN, loadEnv } from './env.js';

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
      loadEnv({ ...base, NODE_ENV: 'production', APP_ORIGIN: 'https://app.example.com' })
        .APP_ORIGIN,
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
