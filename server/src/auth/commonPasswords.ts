import { COMMON_PASSWORDS } from './commonPasswordList.js';

const commonPasswords: ReadonlySet<string> = new Set(COMMON_PASSWORDS);

// true si la contraseña coincide con una de la lista local, sin distinguir mayúsculas. Es solo una
// comprobación: la contraseña no se modifica ni se guarda en minúsculas. No recorta espacios (una
// contraseña con espacios no es la de la lista).
export const isCommonPassword = (password: string): boolean =>
  commonPasswords.has(password.toLowerCase());
