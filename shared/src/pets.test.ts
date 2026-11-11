import { describe, expect, it } from 'vitest';
import {
  PET_NAME_MAX_LENGTH,
  PET_NOTES_MAX_LENGTH,
  PET_WEIGHT_MAX_KG,
  petInputSchema,
  petListResponseSchema,
  petSchema,
} from './pets.js';

const parse = (input: unknown) => petInputSchema.safeParse(input);
const messages = (input: unknown): string[] => {
  const result = parse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

describe('petInputSchema', () => {
  it('acepta solo el nombre y normaliza los opcionales ausentes a null', () => {
    expect(parse({ name: '  Rocky ' })).toMatchObject({
      success: true,
      data: { name: 'Rocky', breed: null, birthDate: null, weightKg: null, sex: null, notes: null },
    });
  });

  it('acepta todos los campos y recorta los textos; vacío equivale a sin valor', () => {
    const result = parse({
      name: 'Luna',
      breed: ' Border collie ',
      birthDate: '2022-02-28',
      weightKg: 12.35,
      sex: 'hembra',
      notes: '  Muy activa  ',
    });
    expect(result).toMatchObject({
      success: true,
      data: {
        name: 'Luna',
        breed: 'Border collie',
        birthDate: '2022-02-28',
        weightKg: 12.35,
        sex: 'hembra',
        notes: 'Muy activa',
      },
    });
    expect(
      parse({ name: 'Luna', breed: '   ', notes: '', sex: null, weightKg: null }),
    ).toMatchObject({
      success: true,
      data: { breed: null, notes: null, sex: null, weightKg: null },
    });
  });

  it('exige un nombre no vacío y de longitud máxima', () => {
    expect(messages({})).toContain('El nombre es obligatorio');
    expect(messages({ name: '   ' })).toContain('El nombre es obligatorio');
    expect(parse({ name: 'a'.repeat(PET_NAME_MAX_LENGTH) }).success).toBe(true);
    expect(parse({ name: 'a'.repeat(PET_NAME_MAX_LENGTH + 1) }).success).toBe(false);
    expect(parse({ name: 123 }).success).toBe(false);
  });

  it('valida el peso: positivo, razonable y con hasta dos decimales', () => {
    for (const weightKg of [0.5, 1, 32.75, PET_WEIGHT_MAX_KG]) {
      expect(parse({ name: 'A', weightKg }).success).toBe(true);
    }
    for (const weightKg of [0, -1, PET_WEIGHT_MAX_KG + 0.01, 12.345, Infinity, NaN, '12']) {
      expect(parse({ name: 'A', weightKg }).success).toBe(false);
    }
  });

  it('valida la fecha de nacimiento: real, no antigua y no futura', () => {
    expect(parse({ name: 'A', birthDate: '2020-02-29' }).success).toBe(true);
    for (const birthDate of ['2021-02-29', '2020-13-01', '20-01-01', 'ayer', '1989-12-31']) {
      expect(parse({ name: 'A', birthDate }).success).toBe(false);
    }
    const future = new Date(Date.now() + 5 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    expect(messages({ name: 'A', birthDate: future })).toContain(
      'La fecha de nacimiento no puede ser futura',
    );
    const today = new Date().toISOString().slice(0, 10);
    expect(parse({ name: 'A', birthDate: today }).success).toBe(true);
  });

  it('el sexo solo admite macho o hembra', () => {
    expect(parse({ name: 'A', sex: 'macho' }).success).toBe(true);
    expect(parse({ name: 'A', sex: 'otro' }).success).toBe(false);
  });

  it('limita las observaciones', () => {
    expect(parse({ name: 'A', notes: 'x'.repeat(PET_NOTES_MAX_LENGTH) }).success).toBe(true);
    expect(parse({ name: 'A', notes: 'x'.repeat(PET_NOTES_MAX_LENGTH + 1) }).success).toBe(false);
  });

  it('rechaza campos desconocidos, en especial el propietario', () => {
    for (const extra of [{ userId: 'u' }, { user_id: 'u' }, { id: 'x' }, { createdAt: 'x' }]) {
      expect(parse({ name: 'A', ...extra }).success).toBe(false);
    }
  });
});

describe('respuestas de mascotas', () => {
  const pet = {
    id: '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10',
    name: 'Rocky',
    breed: null,
    birthDate: null,
    weightKg: null,
    sex: null,
    notes: null,
    photoUrl: null,
    createdAt: '2026-10-28T10:00:00.000Z',
    updatedAt: '2026-10-28T10:00:00.000Z',
  };

  it('valida la mascota y la lista, y no admite el propietario', () => {
    expect(petSchema.safeParse(pet).success).toBe(true);
    expect(petListResponseSchema.safeParse({ pets: [pet] }).success).toBe(true);
    expect(petSchema.safeParse({ ...pet, userId: 'x' }).success).toBe(false);
  });
});
