// Punto de entrada de la función de Vercel (ver server/src/vercel.ts). Se carga el código ya compilado:
// el build (npm run build) genera server/dist/vercel.js antes de empaquetar la función.
export { handler as default } from '../server/dist/vercel.js';
