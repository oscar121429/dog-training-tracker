import { defineConfig } from 'vitest/config';
import { readTestEnv } from './src/testing/loadTestEnv.js';
import { isIntegrationRequested } from './src/testing/requestedProjects.js';

// El proyecto `integration` escribe en una base de datos (vacía tablas y revierte migraciones), así que
// solo se registra si se pide de forma expresa con `--project integration` (lo hace `npm run test:int`).
// `vitest run` a secas, con otro proyecto o con un patrón ejecuta solo las pruebas unitarias: un archivo
// `*.int.test.ts` pasado por ruta, sin ese proyecto, no coincide con nada y no se ejecuta.
const integrationRequested = isIntegrationRequested(process.argv.slice(2));

const unitProject = {
  // Pruebas unitarias y de API con dependencias simuladas: sin BD real ni .env.
  extends: true,
  test: {
    name: 'unit',
    environment: 'node',
    include: ['src/**/*.test.ts', '../shared/src/**/*.test.ts', '../client/src/**/*.test.{ts,tsx}'],
    exclude: ['src/**/*.int.test.ts'],
    env: { NODE_ENV: 'test' },
  },
} as const;

// Solo se construye (y solo lee .env.test) cuando se ha pedido.
const integrationProject = () =>
  ({
    // Pruebas de integración: solo contra la base *_test marcada como desechable (ver
    // src/testing/testDatabase.ts).
    extends: true,
    test: {
      name: 'integration',
      environment: 'node',
      include: ['src/**/*.int.test.ts'],
      globalSetup: ['./src/testing/globalSetup.ts'],
      fileParallelism: false,
      env: {
        NODE_ENV: 'test',
        // Cualquier código que lea DATABASE_URL en estas pruebas usará la base de pruebas.
        DATABASE_URL: readTestEnv().testUrl ?? '',
      },
    },
  }) as const;

export default defineConfig({
  test: {
    projects: integrationRequested ? [unitProject, integrationProject()] : [unitProject],
  },
});
