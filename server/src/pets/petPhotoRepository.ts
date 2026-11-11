import type { PetPhotoContentType } from '@dog-training/shared';
import type { Queryable } from '../db/transaction.js';

// Acceso a las fotografías de las mascotas (tabla pet_photos, independiente de pets). REGLA DE
// AISLAMIENTO: todas las operaciones reciben el id del propietario (de la sesión) y lo incluyen en el
// WHERE; la fotografía de una mascota ajena es indistinguible de una inexistente.

export interface StoredPetPhoto {
  contentType: PetPhotoContentType;
  data: Buffer;
  // Marca de versión (ms desde 1970 de updated_at): sirve de ETag y de parámetro de la URL.
  version: number;
}

export interface NewPetPhoto {
  contentType: PetPhotoContentType;
  data: Buffer;
  width: number;
  height: number;
}

export interface PetPhotoRepository {
  get(userId: string, petId: string): Promise<StoredPetPhoto | null>;
  // Crea o reemplaza. null si la mascota no existe o no es del usuario (no se escribe nada).
  put(userId: string, petId: string, photo: NewPetPhoto): Promise<{ version: number } | null>;
  // true si había una fotografía de una mascota de ese usuario y se eliminó.
  delete(userId: string, petId: string): Promise<boolean>;
}

interface PhotoRow {
  content_type: PetPhotoContentType;
  data: Buffer;
  version: number;
}

const VERSION = 'floor(extract(epoch FROM updated_at) * 1000)::float8';

export const createPetPhotoRepository = (db: Queryable): PetPhotoRepository => ({
  async get(userId, petId) {
    const result = await db.query<PhotoRow>(
      `SELECT content_type, data, ${VERSION} AS version
       FROM pet_photos WHERE user_id = $1 AND pet_id = $2`,
      [userId, petId],
    );
    const row = result.rows[0];
    return row ? { contentType: row.content_type, data: row.data, version: row.version } : null;
  },

  async put(userId, petId, photo) {
    // El SELECT sobre pets con user_id garantiza la propiedad: una mascota ajena no inserta nada.
    const result = await db.query<{ version: number }>(
      `INSERT INTO pet_photos (pet_id, user_id, content_type, byte_size, width, height, data)
       SELECT p.id, p.user_id, $3, $4, $5, $6, $7 FROM pets p WHERE p.user_id = $1 AND p.id = $2
       ON CONFLICT (pet_id) DO UPDATE
         SET content_type = EXCLUDED.content_type, byte_size = EXCLUDED.byte_size,
             width = EXCLUDED.width, height = EXCLUDED.height, data = EXCLUDED.data,
             updated_at = now()
       WHERE pet_photos.user_id = EXCLUDED.user_id
       RETURNING ${VERSION} AS version`,
      [userId, petId, photo.contentType, photo.data.length, photo.width, photo.height, photo.data],
    );
    const row = result.rows[0];
    return row ? { version: row.version } : null;
  },

  async delete(userId, petId) {
    const result = await db.query('DELETE FROM pet_photos WHERE user_id = $1 AND pet_id = $2', [
      userId,
      petId,
    ]);
    return (result.rowCount ?? 0) > 0;
  },
});
