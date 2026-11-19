import { z } from 'zod';

// Inicialización de Zod SOLO para el navegador: desactiva la compilación JIT de los validadores.
//
// Por qué: al construir cada esquema de objeto, Zod 4 comprueba si puede compilar validadores con
// `Function('')`. Con la CSP de la web (sin `unsafe-eval`) esa llamada lanza una excepción que Zod
// captura y trata como «no se puede», pero el navegador la registra igualmente como violación
// `script-src eval` en cada carga de página. Con `jitless` Zod omite la comprobación por completo
// (y valida sin compilar, que para los pocos datos del cliente es indiferente).
//
// Reglas:
//  - Debe ejecutarse ANTES de que se construya ningún esquema, porque la comprobación ocurre al
//    construirlos. El cliente lo importa el primero de todos en `client/src/main.tsx` (un test lo
//    vigila). El orden de evaluación de los módulos ESM sigue el de los `import`.
//  - NO se importa desde el índice de este paquete (`index.ts`) ni desde el servidor: en Node no hay
//    CSP y la compilación JIT sí aporta rendimiento. Solo se alcanza por el subpath
//    `@dog-training/shared/jitless`.
//  - La configuración de Zod es global (`globalThis.__zod_globalConfig`): afecta a todos los
//    esquemas del proceso del navegador, vengan de este paquete o del cliente.
z.config({ jitless: true });
