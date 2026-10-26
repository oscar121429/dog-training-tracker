import { hash, parseOptions, verify } from '@node-rs/argon2';

// La biblioteca declara Algorithm y Version como `const enum` ambientales, que `isolatedModules` no
// permite usar. Se usan sus valores numéricos (index.d.ts de @node-rs/argon2): Algorithm.Argon2d = 0,
// Argon2i = 1, Argon2id = 2; Version.V0x10 = 0, V0x13 = 1. Los tests comprueban el encabezado PHC
// resultante ($argon2id$v=19$...), así que un valor equivocado no pasaría inadvertido.
export const ARGON2_ALGORITHM_ID = 2;
export const ARGON2_VERSION_0X13 = 1;

// Parámetros de Argon2id explícitos (no se depende de los valores por defecto de la biblioteca).
// Más exigentes que el mínimo de OWASP para Argon2id (19 MiB, 2 pasadas, 1 hilo):
//   - memoryCost 65536 KiB (64 MiB) por operación
//   - timeCost 3 pasadas
//   - parallelism 1 hilo
// outputLen 32 bytes y sal aleatoria de 16 bytes (la genera la biblioteca en cada hash).
// Si se cambian, los hashes antiguos siguen siendo válidos (verifyPassword usa los parámetros que
// lleva cada hash) y needsRehash() los marca para recalcularlos. La actualización real se hace
// después de verificar la contraseña en un inicio de sesión correcto, nunca antes.
export const ARGON2_PARAMS = {
  algorithm: ARGON2_ALGORITHM_ID,
  version: ARGON2_VERSION_0X13,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
  outputLen: 32,
} as const;

// Operaciones asíncronas: el cálculo corre en el pool de hilos de libuv, sin bloquear el bucle de
// eventos. La contraseña se pasa tal cual (UTF-8): nunca se recorta ni se normaliza.
export const hashPassword = (password: string): Promise<string> => hash(password, ARGON2_PARAMS);

// Devuelve false si la contraseña no coincide y también si el hash almacenado está mal formado:
// nunca lanza por datos inválidos, para que un hash corrupto no se distinga de una contraseña
// incorrecta ni tumbe la petición.
export const verifyPassword = async (storedHash: string, password: string): Promise<boolean> => {
  try {
    return await verify(storedHash, password);
  } catch {
    return false;
  }
};

// true si el hash no se generó con la política actual (o no se puede interpretar) y conviene
// recalcularlo tras un inicio de sesión correcto.
export const needsRehash = (storedHash: string): boolean => {
  try {
    const current = parseOptions(storedHash);
    return (
      current.algorithm !== ARGON2_PARAMS.algorithm ||
      current.version !== ARGON2_PARAMS.version ||
      current.memoryCost !== ARGON2_PARAMS.memoryCost ||
      current.timeCost !== ARGON2_PARAMS.timeCost ||
      current.parallelism !== ARGON2_PARAMS.parallelism ||
      current.outputLen !== ARGON2_PARAMS.outputLen
    );
  } catch {
    return true;
  }
};
