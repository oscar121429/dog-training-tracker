import { z } from 'zod';

// Mascotas (Fase 2). Los mismos esquemas validan el formulario del cliente y el cuerpo de la API.

export const PET_NAME_MAX_LENGTH = 60;
export const PET_BREED_MAX_LENGTH = 80;
export const PET_NOTES_MAX_LENGTH = 2000;
export const PET_WEIGHT_MAX_KG = 150;
export const PET_MIN_BIRTH_DATE = '1990-01-01';
export const MAX_PETS_PER_USER = 50;
export const PET_SEXES = ['macho', 'hembra'] as const;

const countCharacters = (value: string): number => Array.from(value).length;

// Texto opcional: se recorta y una cadena vacía o ausente equivale a "sin valor" (null).
const optionalText = (max: number, tooLong: string) =>
  z
    .string({ error: 'El valor no es válido' })
    .trim()
    .refine((value) => countCharacters(value) <= max, { error: tooLong })
    .nullish()
    .transform((value) => (value === undefined || value === null || value === '' ? null : value));

const isRealDate = (value: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
};

// Hoy (UTC) más un día de margen: no se rechaza la fecha de hoy a quien vive al este de UTC.
const latestAllowedBirthDate = (): string =>
  new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);

const birthDateSchema = z
  .string({ error: 'La fecha de nacimiento no es válida' })
  .trim()
  .nullish()
  .transform((value) => (value === undefined || value === null || value === '' ? null : value))
  .superRefine((value, context) => {
    if (value === null) return;
    if (!isRealDate(value)) {
      context.addIssue({ code: 'custom', message: 'La fecha de nacimiento no es válida' });
    } else if (value < PET_MIN_BIRTH_DATE) {
      context.addIssue({ code: 'custom', message: 'La fecha de nacimiento es demasiado antigua' });
    } else if (value > latestAllowedBirthDate()) {
      context.addIssue({ code: 'custom', message: 'La fecha de nacimiento no puede ser futura' });
    }
  });

// Peso en kg con hasta dos decimales.
const weightSchema = z
  .number({ error: 'El peso no es válido' })
  .nullish()
  .transform((value) => value ?? null)
  .superRefine((value, context) => {
    if (value === null) return;
    if (!Number.isFinite(value) || value <= 0) {
      context.addIssue({ code: 'custom', message: 'El peso debe ser mayor que 0' });
    } else if (value > PET_WEIGHT_MAX_KG) {
      context.addIssue({
        code: 'custom',
        message: `El peso no puede superar los ${PET_WEIGHT_MAX_KG} kg`,
      });
    } else if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
      context.addIssue({ code: 'custom', message: 'El peso admite como máximo dos decimales' });
    }
  });

const sexSchema = z
  .enum(PET_SEXES, { error: 'El sexo no es válido' })
  .nullish()
  .transform((value) => value ?? null);

// Datos editables de una mascota. Objeto estricto: se rechaza cualquier campo desconocido (p. ej. un
// userId enviado por el cliente). Los opcionales ausentes se normalizan a null.
export const petInputSchema = z.strictObject({
  name: z
    .string({ error: 'El nombre es obligatorio' })
    .trim()
    .min(1, { error: 'El nombre es obligatorio' })
    .refine((value) => countCharacters(value) <= PET_NAME_MAX_LENGTH, {
      error: `El nombre no puede superar los ${PET_NAME_MAX_LENGTH} caracteres`,
    }),
  breed: optionalText(
    PET_BREED_MAX_LENGTH,
    `La raza no puede superar los ${PET_BREED_MAX_LENGTH} caracteres`,
  ),
  birthDate: birthDateSchema,
  weightKg: weightSchema,
  sex: sexSchema,
  notes: optionalText(
    PET_NOTES_MAX_LENGTH,
    `Las observaciones no pueden superar los ${PET_NOTES_MAX_LENGTH} caracteres`,
  ),
});

export type PetInput = z.input<typeof petInputSchema>;
export type PetData = z.output<typeof petInputSchema>;

// Mascota tal como la devuelve la API. Nunca incluye el identificador del propietario.
export const petSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1),
  breed: z.string().nullable(),
  birthDate: z.string().nullable(),
  weightKg: z.number().nullable(),
  sex: z.enum(PET_SEXES).nullable(),
  notes: z.string().nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const petResponseSchema = z.strictObject({ pet: petSchema });
export const petListResponseSchema = z.strictObject({ pets: z.array(petSchema) });

export type Pet = z.infer<typeof petSchema>;
export type PetResponse = z.infer<typeof petResponseSchema>;
export type PetListResponse = z.infer<typeof petListResponseSchema>;
