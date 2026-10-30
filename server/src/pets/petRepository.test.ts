import { MAX_PETS_PER_USER, TRAINING_SHIFTS, type PetData } from '@dog-training/shared';
import { describe, expect, it, vi } from 'vitest';
import type { Queryable } from '../db/transaction.js';
import { createPetRepository } from './petRepository.js';

// Pruebas del SQL de `create` con una base simulada (sin PostgreSQL): una única sentencia parametrizada
// que inserta la mascota y sus turnos. La atomicidad y la integridad real se prueban contra
// PostgreSQL en routes/pets.int.test.ts.

const USER = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const PET = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';

const DATA: PetData = {
  name: "Luna'; DROP TABLE pets; --",
  breed: 'Border collie',
  birthDate: '2022-02-28',
  weightKg: 12.35,
  sex: 'hembra',
  notes: null,
};

const fakeDb = (rows: unknown[]) => {
  const query = vi.fn(async (_text: string, _values?: unknown[]) => ({
    rows,
    rowCount: rows.length,
  }));
  return { db: { query } as unknown as Queryable, query };
};

const petRow = {
  id: PET,
  name: DATA.name,
  breed: 'Border collie',
  birth_date: '2022-02-28',
  weight_kg: 12.35,
  sex: 'hembra',
  notes: null,
  created_at: new Date('2026-10-30T10:00:00.000Z'),
  updated_at: new Date('2026-10-30T10:00:00.000Z'),
};

describe('petRepository.create: mascota y turnos en una sola sentencia', () => {
  it('hace una única consulta que inserta la mascota y sus turnos', async () => {
    const { db, query } = fakeDb([petRow]);
    const result = await createPetRepository(db).create(USER, DATA);

    expect(result).toMatchObject({ created: true, pet: { id: PET, name: DATA.name } });
    expect(query).toHaveBeenCalledTimes(1);
    const sql = query.mock.calls[0]?.[0] ?? '';
    expect(sql).toMatch(/^\s*WITH new_pet AS \(\s*INSERT INTO pets/);
    expect(sql).toMatch(/INSERT INTO pet_training_shifts \(pet_id, user_id, shift, enabled\)/);
    // Los turnos salen de la mascota recién insertada, con el propietario de la sesión y activos.
    expect(sql).toMatch(/FROM new_pet p/);
    expect(sql).toMatch(/\$1::uuid, s\.shift, true/);
    expect(sql).toMatch(/SELECT \* FROM new_pet\s*$/);
  });

  it('los turnos salen de la constante compartida y los valores van como parámetros', async () => {
    const { db, query } = fakeDb([petRow]);
    await createPetRepository(db).create(USER, DATA);

    const [sql = '', values] = query.mock.calls[0] ?? [];
    expect(values).toEqual([
      USER,
      DATA.name,
      DATA.breed,
      DATA.birthDate,
      DATA.weightKg,
      DATA.sex,
      DATA.notes,
      MAX_PETS_PER_USER,
      [...TRAINING_SHIFTS],
    ]);
    expect(values?.[8]).toEqual(['casa', 'manana', 'tarde', 'noche']);
    // Nada de lo recibido se interpola en el SQL.
    expect(sql).not.toContain('DROP TABLE');
    for (const shift of TRAINING_SHIFTS) expect(sql).not.toContain(`'${shift}'`);
  });

  it('conserva la condición del límite de mascotas por usuario', async () => {
    const { db, query } = fakeDb([petRow]);
    await createPetRepository(db).create(USER, DATA);

    const sql = query.mock.calls[0]?.[0] ?? '';
    expect(sql).toMatch(/WHERE \(SELECT count\(\*\) FROM pets WHERE user_id = \$1\) < \$8/);
  });

  it('si no se devuelve ninguna fila (límite alcanzado), responde limit con una sola consulta', async () => {
    const { db, query } = fakeDb([]);
    const result = await createPetRepository(db).create(USER, DATA);

    expect(result).toEqual({ created: false, reason: 'limit' });
    expect(query).toHaveBeenCalledTimes(1);
  });
});
