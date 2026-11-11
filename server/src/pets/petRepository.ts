import { MAX_PETS_PER_USER, TRAINING_SHIFTS, type Pet, type PetData } from '@dog-training/shared';
import type { Queryable } from '../db/transaction.js';

// Acceso a datos de las mascotas. REGLA DE AISLAMIENTO: todas las operaciones reciben el id del
// propietario (que sale de la sesión, nunca del cliente) y lo incluyen en el WHERE: una mascota de
// otra persona es indistinguible de una inexistente (null / false).

export type CreatePetResult = { created: true; pet: Pet } | { created: false; reason: 'limit' };

export interface PetRepository {
  list(userId: string): Promise<Pet[]>;
  get(userId: string, petId: string): Promise<Pet | null>;
  create(userId: string, data: PetData): Promise<CreatePetResult>;
  update(userId: string, petId: string, data: PetData): Promise<Pet | null>;
  // true si había una mascota de ese usuario y se eliminó.
  delete(userId: string, petId: string): Promise<boolean>;
}

interface PetRow {
  id: string;
  name: string;
  breed: string | null;
  birth_date: string | null;
  weight_kg: number | null;
  sex: 'macho' | 'hembra' | null;
  notes: string | null;
  // Versión de la fotografía (ms de pet_photos.updated_at) o null: nunca la imagen.
  photo_version: number | null;
  created_at: Date;
  updated_at: Date;
}

// La fecha sale como texto YYYY-MM-DD (el controlador de pg convertiría un `date` en un Date con zona
// horaria local) y el peso como número (numeric llega como texto).
const COLUMNS = `id, name, breed, to_char(birth_date, 'YYYY-MM-DD') AS birth_date,
  weight_kg::float8 AS weight_kg, sex, notes,
  (SELECT floor(extract(epoch FROM ph.updated_at) * 1000)::float8
   FROM pet_photos ph WHERE ph.pet_id = pets.id) AS photo_version,
  created_at, updated_at`;

const toPet = (row: PetRow): Pet => ({
  id: row.id,
  name: row.name,
  breed: row.breed,
  birthDate: row.birth_date,
  weightKg: row.weight_kg,
  sex: row.sex,
  notes: row.notes,
  photoUrl:
    row.photo_version === null || row.photo_version === undefined
      ? null
      : `/api/pets/${row.id}/photo?v=${row.photo_version}`,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

export const createPetRepository = (db: Queryable): PetRepository => ({
  async list(userId) {
    const result = await db.query<PetRow>(
      `SELECT ${COLUMNS} FROM pets WHERE user_id = $1 ORDER BY lower(name), created_at, id`,
      [userId],
    );
    return result.rows.map(toPet);
  },

  async get(userId, petId) {
    const result = await db.query<PetRow>(
      `SELECT ${COLUMNS} FROM pets WHERE user_id = $1 AND id = $2`,
      [userId, petId],
    );
    const row = result.rows[0];
    return row ? toPet(row) : null;
  },

  async create(userId, data) {
    // Una única sentencia (atómica): inserta la mascota con el límite como condición (sin lectura
    // previa separada) y, de ella, sus turnos, todos activos. Si el límite se alcanza `new_pet` queda
    // vacío y no se inserta ningún turno; si falla cualquier inserción, no se escribe nada. La FK
    // (pet_id, user_id) de los turnos se comprueba al final de la sentencia, con la mascota ya insertada.
    const result = await db.query<PetRow>(
      `WITH new_pet AS (
         INSERT INTO pets (user_id, name, breed, birth_date, weight_kg, sex, notes)
         SELECT $1, $2, $3, $4, $5, $6, $7
         WHERE (SELECT count(*) FROM pets WHERE user_id = $1) < $8
         RETURNING ${COLUMNS}
       ), new_shifts AS (
         INSERT INTO pet_training_shifts (pet_id, user_id, shift, enabled)
         SELECT p.id, $1::uuid, s.shift, true
         FROM new_pet p
         CROSS JOIN unnest($9::text[]) AS s (shift)
       )
       SELECT * FROM new_pet`,
      [
        userId,
        data.name,
        data.breed,
        data.birthDate,
        data.weightKg,
        data.sex,
        data.notes,
        MAX_PETS_PER_USER,
        [...TRAINING_SHIFTS],
      ],
    );
    const row = result.rows[0];
    return row ? { created: true, pet: toPet(row) } : { created: false, reason: 'limit' };
  },

  async update(userId, petId, data) {
    const result = await db.query<PetRow>(
      `UPDATE pets
       SET name = $3, breed = $4, birth_date = $5, weight_kg = $6, sex = $7, notes = $8,
           updated_at = now()
       WHERE user_id = $1 AND id = $2
       RETURNING ${COLUMNS}`,
      [userId, petId, data.name, data.breed, data.birthDate, data.weightKg, data.sex, data.notes],
    );
    const row = result.rows[0];
    return row ? toPet(row) : null;
  },

  async delete(userId, petId) {
    const result = await db.query('DELETE FROM pets WHERE user_id = $1 AND id = $2', [
      userId,
      petId,
    ]);
    return (result.rowCount ?? 0) > 0;
  },
});
