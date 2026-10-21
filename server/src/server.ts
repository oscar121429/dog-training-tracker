import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { checkDatabase, createPool } from './db/pool.js';

const main = async (): Promise<void> => {
  const env = loadEnv();
  const pool = createPool(env.DATABASE_URL);
  const app = createApp({ checkDatabase: () => checkDatabase(pool) });

  const server = app.listen(env.PORT, () => {
    console.log(`API escuchando en http://localhost:${env.PORT}`);
  });

  const shutdown = (signal: string): void => {
    console.log(`${signal} recibido, cerrando...`);
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
