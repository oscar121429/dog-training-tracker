import { describe, expect, it, vi } from 'vitest';
import type { Queryable } from '../db/transaction.js';
import { jpegImage } from '../testing/petPhotoFixtures.js';
import { createPetPhotoRepository } from './petPhotoRepository.js';
import { createPetRepository } from './petRepository.js';

// SQL de las fotografías con una base simulada (sin PostgreSQL): propiedad en cada consulta, parámetros
// en lugar de interpolación y nada de imágenes en las consultas de mascotas. El comportamiento real
// contra PostgreSQL no se ha podido probar (no se ejecutan pruebas de integración en esta tarea).

const USER = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const PET = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';

const fakeDb = (rows: unknown[], rowCount = rows.length) => {
  const query = vi.fn(async (_text: string, _values?: unknown[]) => ({ rows, rowCount }));
  return { db: { query } as unknown as Queryable, query };
};

describe('petPhotoRepository', () => {
  it('get: filtra por usuario Y mascota y devuelve tipo, datos y versión', async () => {
    const data = jpegImage(512);
    const { db, query } = fakeDb([{ content_type: 'image/jpeg', data, version: 1700000000000 }]);
    const photo = await createPetPhotoRepository(db).get(USER, PET);
    expect(photo).toEqual({ contentType: 'image/jpeg', data, version: 1700000000000 });
    const [sql, values] = query.mock.calls[0]!;
    expect(sql).toMatch(/WHERE user_id = \$1 AND pet_id = \$2/);
    expect(values).toEqual([USER, PET]);
  });

  it('get: sin fila (inexistente o de otra persona) devuelve null', async () => {
    const { db } = fakeDb([]);
    expect(await createPetPhotoRepository(db).get(USER, PET)).toBeNull();
  });

  it('put: inserta solo si la mascota es del usuario y reemplaza si ya había (UPSERT)', async () => {
    const data = jpegImage(512);
    const { db, query } = fakeDb([{ version: 1700000000001 }]);
    const saved = await createPetPhotoRepository(db).put(USER, PET, {
      contentType: 'image/jpeg',
      data,
      width: 512,
      height: 512,
    });
    expect(saved).toEqual({ version: 1700000000001 });
    const [sql, values] = query.mock.calls[0]!;
    expect(sql).toMatch(/FROM pets p WHERE p\.user_id = \$1 AND p\.id = \$2/);
    expect(sql).toMatch(/ON CONFLICT \(pet_id\) DO UPDATE/);
    expect(sql).toMatch(/WHERE pet_photos\.user_id = EXCLUDED\.user_id/);
    expect(values).toEqual([USER, PET, 'image/jpeg', data.length, 512, 512, data]);
  });

  it('put: mascota ajena o inexistente (no inserta nada) devuelve null', async () => {
    const { db } = fakeDb([]);
    const result = await createPetPhotoRepository(db).put(USER, PET, {
      contentType: 'image/png',
      data: Buffer.alloc(10),
      width: 100,
      height: 100,
    });
    expect(result).toBeNull();
  });

  it('delete: true solo si se eliminó una fila, filtrando por usuario', async () => {
    const hit = fakeDb([], 1);
    expect(await createPetPhotoRepository(hit.db).delete(USER, PET)).toBe(true);
    expect(hit.query.mock.calls[0]![0]).toMatch(/WHERE user_id = \$1 AND pet_id = \$2/);
    expect(await createPetPhotoRepository(fakeDb([], 0).db).delete(USER, PET)).toBe(false);
  });
});

describe('petRepository: la fotografía no viaja con la mascota', () => {
  const row = (photoVersion: number | null) => ({
    id: PET,
    name: 'Luna',
    breed: null,
    birth_date: null,
    weight_kg: null,
    sex: null,
    notes: null,
    photo_version: photoVersion,
    created_at: new Date('2026-10-30T10:00:00.000Z'),
    updated_at: new Date('2026-10-30T10:00:00.000Z'),
  });

  it('el listado pide solo la versión (subconsulta), nunca los datos binarios', async () => {
    const { db, query } = fakeDb([row(1700000000000)]);
    const [pet] = await createPetRepository(db).list(USER);
    expect(pet?.photoUrl).toBe(`/api/pets/${PET}/photo?v=1700000000000`);
    const sql = query.mock.calls[0]![0];
    expect(sql).toMatch(/FROM pet_photos ph WHERE ph\.pet_id = pets\.id/);
    expect(sql).not.toMatch(/\bph\.data\b|\bdata\b/);
  });

  it('sin fotografía, photoUrl es null', async () => {
    const { db } = fakeDb([row(null)]);
    const [pet] = await createPetRepository(db).list(USER);
    expect(pet?.photoUrl).toBeNull();
  });
});
