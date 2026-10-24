import { migrateTestDatabase } from './prepareTestDatabase.js';

// Uso: tsx src/testing/migrateTest.ts <up|down>
const main = async (): Promise<void> => {
  const direction = process.argv[2];
  if (direction !== 'up' && direction !== 'down') {
    throw new Error('Indica la dirección: "up" o "down"');
  }
  await migrateTestDatabase(direction);
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
