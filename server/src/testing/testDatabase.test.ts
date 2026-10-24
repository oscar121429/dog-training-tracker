import { describe, expect, it } from 'vitest';
import {
  assertSafeTestDatabaseUrl,
  isTestDatabaseName,
  resolveDevelopmentUrl,
  UnsafeTestDatabaseError,
} from './testDatabase.js';

const dev = 'postgresql://user:secret-pass@localhost:5432/dogapp_dev';

describe('assertSafeTestDatabaseUrl', () => {
  it('acepta una base cuyo nombre termina en _test', () => {
    const url = 'postgresql://user:secret-pass@localhost:5432/dogapp_test';
    expect(assertSafeTestDatabaseUrl(url, { developmentUrl: dev })).toBe(url);
  });

  it('rechaza la base de desarrollo', () => {
    expect(() => assertSafeTestDatabaseUrl(dev, { developmentUrl: dev })).toThrow(
      UnsafeTestDatabaseError,
    );
  });

  it('rechaza nombres que no terminan en _test', () => {
    for (const name of ['dogapp', 'dogapp_dev', 'dogapp_testing', 'test_dogapp', 'postgres']) {
      const url = `postgresql://user:pw@localhost:5432/${name}`;
      expect(() => assertSafeTestDatabaseUrl(url)).toThrow(UnsafeTestDatabaseError);
    }
  });

  it('rechaza la misma base que DATABASE_URL aunque se llame *_test', () => {
    const same = 'postgresql://user:pw@localhost:5432/dogapp_test';
    expect(() => assertSafeTestDatabaseUrl(same, { developmentUrl: same })).toThrow(/misma base/);
  });

  it('rechaza una URL ausente, inválida o que no sea de PostgreSQL', () => {
    expect(() => assertSafeTestDatabaseUrl(undefined)).toThrow(/TEST_DATABASE_URL/);
    expect(() => assertSafeTestDatabaseUrl('no-es-una-url')).toThrow(UnsafeTestDatabaseError);
    expect(() => assertSafeTestDatabaseUrl('mysql://u:p@localhost/x_test')).toThrow(
      UnsafeTestDatabaseError,
    );
  });

  it('rechaza ejecutar con NODE_ENV=production', () => {
    const url = 'postgresql://user:pw@localhost:5432/dogapp_test';
    expect(() => assertSafeTestDatabaseUrl(url, { nodeEnv: 'production' })).toThrow(/production/);
  });

  it('nunca incluye credenciales en los mensajes de error', () => {
    const attempts = [dev, 'postgresql://user:secret-pass@localhost:5432/otra', 'secret-pass'];
    for (const attempt of attempts) {
      try {
        assertSafeTestDatabaseUrl(attempt, { developmentUrl: dev });
      } catch (error) {
        expect((error as Error).message).not.toContain('secret-pass');
      }
    }
  });
});

describe('resolveDevelopmentUrl', () => {
  const testUrl = 'postgresql://user:pw@localhost:5432/dogapp_test';

  it('prefiere la DATABASE_URL de .env', () => {
    expect(resolveDevelopmentUrl({ fileValue: dev, envValue: testUrl, testUrl })).toBe(dev);
  });

  it('sin .env usa la variable de entorno si es distinta de la de pruebas', () => {
    expect(resolveDevelopmentUrl({ fileValue: undefined, envValue: dev, testUrl })).toBe(dev);
  });

  it('sin .env ignora la variable si es la URL de pruebas sobrescrita por Vitest', () => {
    expect(resolveDevelopmentUrl({ fileValue: undefined, envValue: testUrl, testUrl })).toBe(
      undefined,
    );
  });

  it('sin ninguna fuente no hay URL de desarrollo', () => {
    expect(resolveDevelopmentUrl({ fileValue: undefined, envValue: undefined, testUrl })).toBe(
      undefined,
    );
  });

  it('con .env apuntando a la base de pruebas, la guarda sigue rechazándolo', () => {
    const development = resolveDevelopmentUrl({ fileValue: testUrl, envValue: testUrl, testUrl });
    expect(() => assertSafeTestDatabaseUrl(testUrl, { developmentUrl: development })).toThrow(
      /misma base/,
    );
  });

  it('sin .env, una DATABASE_URL de desarrollo distinta se compara con la de pruebas', () => {
    const development = resolveDevelopmentUrl({ fileValue: undefined, envValue: dev, testUrl });
    expect(assertSafeTestDatabaseUrl(testUrl, { developmentUrl: development })).toBe(testUrl);
  });
});

describe('isTestDatabaseName', () => {
  it('solo acepta nombres que terminan en _test', () => {
    expect(isTestDatabaseName('dogapp_test')).toBe(true);
    expect(isTestDatabaseName('dogapp_dev')).toBe(false);
    expect(isTestDatabaseName('test')).toBe(false);
  });
});
