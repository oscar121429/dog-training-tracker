import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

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
} => ({
  testUrl: process.env.TEST_DATABASE_URL ?? readEnvFile('.env.test').TEST_DATABASE_URL,
  developmentUrl: readEnvFile('.env').DATABASE_URL ?? process.env.DATABASE_URL,
});
