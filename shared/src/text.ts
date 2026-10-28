import { z } from 'zod';

// Helpers de validación de texto compartidos por los esquemas (no se exportan desde index.ts).

// Cuenta caracteres Unicode (puntos de código), no unidades UTF-16: un emoji cuenta como 1.
export const countCharacters = (value: string): number => Array.from(value).length;

// Texto opcional: se recorta y una cadena vacía o ausente equivale a "sin valor" (null).
export const optionalText = (max: number, tooLong: string) =>
  z
    .string({ error: 'El valor no es válido' })
    .trim()
    .refine((value) => countCharacters(value) <= max, { error: tooLong })
    .nullish()
    .transform((value) => (value === undefined || value === null || value === '' ? null : value));
