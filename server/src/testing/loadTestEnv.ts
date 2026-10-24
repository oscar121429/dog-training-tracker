import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { resolveDevelopmentUrl } from './testDatabase.js';

const rootDir = path.resolve(import.meta.dirname, '../../..');

const readEnvFile = (name: string): Record<string, string | undefined> => {
  try {
    return parseEnv(readFileSync(path.join(rootDir, name), 'utf8'));
  } catch {
    return {};
  }
};

// TEST_DATABASE_URL sale de la variable de entorno o de .env.test. DATABASE_URL (la de desarrollo)
// solo se lee para comprobar que no coincide con la de pruebas; nunca se usa para conectar.
export const readTestEnv = (): {
  testUrl: string | undefined;
  developmentUrl: string | undefined;
} => {
  const testUrl = process.env.TEST_DATABASE_URL ?? readEnvFile('.env.test').TEST_DATABASE_URL;
  return {
    testUrl,
    developmentUrl: resolveDevelopmentUrl({
      fileValue: readEnvFile('.env').DATABASE_URL,
      envValue: process.env.DATABASE_URL,
      testUrl,
    }),
  };
};
