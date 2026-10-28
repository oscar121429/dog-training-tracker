import { defineConfig } from 'vitest/config';
import { readTestEnv } from './src/testing/loadTestEnv.js';

export default defineConfig({
  test: {
    projects: [
      {
        // Pruebas unitarias y de API con dependencias simuladas: sin BD real ni .env.
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: [
            'src/**/*.test.ts',
            '../shared/src/**/*.test.ts',
            '../client/src/**/*.test.{ts,tsx}',
          ],
          exclude: ['src/**/*.int.test.ts'],
          env: { NODE_ENV: 'test' },
        },
      },
      {
        // Pruebas de integración: solo contra la base *_test (ver src/testing/testDatabase.ts).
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
      },
    ],
  },
});
