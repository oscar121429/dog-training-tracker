import { describe, expect, it } from 'vitest';
import {
  assertSafeTestDatabaseUrl,
  isTestDatabaseName,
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

describe('isTestDatabaseName', () => {
  it('solo acepta nombres que terminan en _test', () => {
    expect(isTestDatabaseName('dogapp_test')).toBe(true);
    expect(isTestDatabaseName('dogapp_dev')).toBe(false);
    expect(isTestDatabaseName('test')).toBe(false);
  });
});
