import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Las pruebas no deben depender de .env ni de una base de datos real.
    env: { NODE_ENV: 'test' },
  },
});
