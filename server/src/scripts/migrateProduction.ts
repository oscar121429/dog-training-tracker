import { runMigrateProductionCli } from './migrateProductionCli.js';

// Migraciones de PRODUCCIÓN. Orden manual, nunca automática:
//
//   node server/dist/scripts/migrateProduction.js [up] --confirm <nombre_de_la_base>
//   npm run migrate:prod -- --confirm <nombre_de_la_base>      (tras npm run build)
//
// --confirm es OBLIGATORIO y debe ser exactamente el nombre de la base de DATABASE_URL: se comprueba
// antes de conectar. Usa exclusivamente DATABASE_URL del entorno del proceso. Se niega a ejecutarse
// contra localhost, contra bases cuyo nombre no termine en «_prod» o «_staging», contra TEST_DATABASE_URL o contra
// una base marcada como desechable de pruebas, y solo aplica migraciones (nunca las revierte).
// Cada migración va en su propia transacción; si una falla, ver el mensaje de recuperación.
process.exitCode = await runMigrateProductionCli();
