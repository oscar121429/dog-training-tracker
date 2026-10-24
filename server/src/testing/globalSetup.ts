import { migrateTestDatabase } from './prepareTestDatabase.js';

// Se ejecuta una vez antes de las pruebas de integración. Si algo falla (p. ej. una guarda rechaza
// la base de datos), se relanza sin traza: Vitest falla al formatear trazas de este fichero y
// ocultaría el motivo.
export default async function setup(): Promise<void> {
  try {
    await migrateTestDatabase('up', { quiet: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const clean = new Error(`[integración] ${message || 'no se pudo preparar la base de pruebas'}`);
    clean.stack = clean.message;
    throw clean;
  }
}
