import {
  PET_PHOTO_MAX_BYTES,
  petListResponseSchema,
  petPhotoUploadResponseSchema,
  petResponseSchema,
} from '@dog-training/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createPostgresAuthService } from '../auth/postgresAuthService.js';
import { generateCsrfToken, generateSessionId, hashSessionId } from '../auth/sessionTokens.js';
import { createPetPhotoRepository } from '../pets/petPhotoRepository.js';
import { createPetRepository } from '../pets/petRepository.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { jpegImage, pngImage } from '../testing/petPhotoFixtures.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';
import { resetTestDatabase } from '../testing/testDatabase.js';

const COOKIE = 'dogapp_sid';

interface TestUser {
  id: string;
  cookie: string;
  csrf: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Fotografías con PostgreSQL de pruebas (openTestPool exige una base *_test marcada y comprueba
// current_database() antes de escribir). Requiere la migración create-pet-photos aplicada en esa base.
describe('fotografías de mascotas con PostgreSQL de pruebas', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;

  const createUser = async (email: string): Promise<TestUser> => {
    const created = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, email_verified_at)
       VALUES ($1, 'hash-de-prueba', now()) RETURNING id`,
      [email],
    );
    const id = created.rows[0]?.id ?? '';
    const sessionId = generateSessionId();
    const csrf = generateCsrfToken();
    await pool.query(
      `INSERT INTO sessions (id_hash, user_id, csrf_token, expires_at)
       VALUES ($1, $2, $3, now() + interval '30 days')`,
      [hashSessionId(sessionId), id, csrf],
    );
    return { id, cookie: `${COOKIE}=${sessionId}`, csrf };
  };

  const createPet = async (user: TestUser, name = 'Luna'): Promise<string> => {
    const res = await request(app)
      .post('/api/pets')
      .set('Cookie', user.cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', user.csrf)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ name }));
    expect(res.status).toBe(201);
    return petResponseSchema.parse(res.body).pet.id;
  };

  const put = (user: TestUser, petId: string, body: Buffer, type = 'image/jpeg') =>
    request(app)
      .put(`/api/pets/${petId}/photo`)
      .set('Cookie', user.cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', user.csrf)
      .set('Content-Type', type)
      .send(body);
  const getPhoto = (user: TestUser, petId: string, query = '') =>
    request(app)
      .get(`/api/pets/${petId}/photo${query}`)
      .set('Cookie', user.cookie)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
  const del = (user: TestUser, petId: string) =>
    request(app)
      .delete(`/api/pets/${petId}/photo`)
      .set('Cookie', user.cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', user.csrf);
  const listPets = async (user: TestUser) => {
    const res = await request(app).get('/api/pets').set('Cookie', user.cookie);
    return { res, pets: petListResponseSchema.parse(res.body).pets };
  };
  const photoRows = async () =>
    (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM pet_photos')).rows[0]?.n ?? 0;

  beforeAll(async () => {
    pool = await openTestPool();
    const authService = await createPostgresAuthService(pool);
    app = createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService,
        petRepository: createPetRepository(pool),
        petPhotoRepository: createPetPhotoRepository(pool),
      }),
    );
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  describe('subir, consultar, sustituir y eliminar', () => {
    it('sube una fotografía, la lista la referencia y la imagen se sirve idéntica', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      expect((await listPets(ana)).pets[0]?.photoUrl).toBeNull();

      const image = jpegImage(512);
      const uploaded = await put(ana, petId, image);
      expect(uploaded.status).toBe(200);
      const { photoUrl } = petPhotoUploadResponseSchema.parse(uploaded.body);
      expect(photoUrl).toMatch(new RegExp(`^/api/pets/${petId}/photo\\?v=\\d+$`));

      const { pets } = await listPets(ana);
      expect(pets[0]?.photoUrl).toBe(photoUrl);

      const fetched = await getPhoto(ana, petId, photoUrl.slice(photoUrl.indexOf('?')));
      expect(fetched.status).toBe(200);
      expect(fetched.headers['content-type']).toBe('image/jpeg');
      expect(Buffer.compare(fetched.body as Buffer, image)).toBe(0);
    });

    it('la respuesta de mascotas nunca incluye los datos binarios de la imagen', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      await put(ana, petId, jpegImage(512, 512, PET_PHOTO_MAX_BYTES));
      const { res } = await listPets(ana);
      expect(res.text.length).toBeLessThan(2000);
      expect(res.text).not.toContain('data');
    });

    it('crear y editar una mascota con foto devuelven su photoUrl (RETURNING con subconsulta)', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      const { photoUrl } = petPhotoUploadResponseSchema.parse(
        (await put(ana, petId, jpegImage(512))).body,
      );
      const updated = await request(app)
        .put(`/api/pets/${petId}`)
        .set('Cookie', ana.cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('X-CSRF-Token', ana.csrf)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ name: 'Luna II' }));
      expect(petResponseSchema.parse(updated.body).pet.photoUrl).toBe(photoUrl);
      const one = await request(app).get(`/api/pets/${petId}`).set('Cookie', ana.cookie);
      expect(petResponseSchema.parse(one.body).pet.photoUrl).toBe(photoUrl);
    });

    it('sustituir deja una sola fila, cambia la versión de la URL y el contenido', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      const first = petPhotoUploadResponseSchema.parse(
        (await put(ana, petId, jpegImage(512))).body,
      );
      await sleep(15);
      const second = petPhotoUploadResponseSchema.parse(
        (await put(ana, petId, pngImage(300))).body,
      );
      expect(second.photoUrl).not.toBe(first.photoUrl);
      expect(await photoRows()).toBe(1);
      const fetched = await getPhoto(ana, petId);
      expect(fetched.headers['content-type']).toBe('image/png');
      expect(Buffer.compare(fetched.body as Buffer, pngImage(300))).toBe(0);
      expect((await listPets(ana)).pets[0]?.photoUrl).toBe(second.photoUrl);
    });

    it('elimina: 204, la lista vuelve a null, la imagen da 404 y repetirlo da 404', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      await put(ana, petId, jpegImage(512));
      expect((await del(ana, petId)).status).toBe(204);
      expect(await photoRows()).toBe(0);
      expect((await listPets(ana)).pets[0]?.photoUrl).toBeNull();
      expect((await getPhoto(ana, petId)).status).toBe(404);
      expect((await del(ana, petId)).status).toBe(404);
    });
  });

  describe('versionado de la URL, ETag y caché', () => {
    it('con la versión vigente: caché privada de larga duración; con otra, revalidación; ETag y 304', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      const { photoUrl } = petPhotoUploadResponseSchema.parse(
        (await put(ana, petId, jpegImage(512))).body,
      );
      const query = photoUrl.slice(photoUrl.indexOf('?'));
      const current = await getPhoto(ana, petId, query);
      expect(current.headers['cache-control']).toBe('private, max-age=31536000, immutable');
      expect(current.headers.etag).toMatch(/^"\d+"$/);
      expect(current.headers.etag).toBe(`"${query.slice(3)}"`);

      const stale = await getPhoto(ana, petId, '?v=1');
      expect(stale.headers['cache-control']).toBe('private, no-cache');

      const revalidated = await request(app)
        .get(`/api/pets/${petId}/photo`)
        .set('Cookie', ana.cookie)
        .set('If-None-Match', current.headers.etag as string);
      expect(revalidated.status).toBe(304);
    });

    it('al sustituir, la versión antigua deja de ser «vigente»', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      const first = petPhotoUploadResponseSchema.parse(
        (await put(ana, petId, jpegImage(512))).body,
      );
      await sleep(15);
      await put(ana, petId, jpegImage(256));
      const old = await getPhoto(ana, petId, first.photoUrl.slice(first.photoUrl.indexOf('?')));
      expect(old.headers['cache-control']).toBe('private, no-cache');
    });
  });

  describe('aislamiento, sesión y CSRF', () => {
    it('una mascota de otra persona o inexistente da 404 en todo y no se escribe nada', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const anaPet = await createPet(ana);
      const missing = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

      expect((await put(bea, anaPet, jpegImage(512))).status).toBe(404);
      expect((await put(bea, missing, jpegImage(512))).status).toBe(404);
      expect(await photoRows()).toBe(0);

      await put(ana, anaPet, jpegImage(512));
      expect((await getPhoto(bea, anaPet)).status).toBe(404);
      expect((await del(bea, anaPet)).status).toBe(404);
      expect(await photoRows()).toBe(1);
      expect((await getPhoto(ana, anaPet)).status).toBe(200);
    });

    it('la fotografía de una persona no aparece en la lista de otra', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const anaPet = await createPet(ana);
      const beaPet = await createPet(bea, 'Rex');
      await put(ana, anaPet, jpegImage(512));
      expect((await listPets(bea)).pets.map((pet) => [pet.id, pet.photoUrl])).toEqual([
        [beaPet, null],
      ]);
    });

    it('sin sesión: 401; sin CSRF o con uno ajeno: 403; y no se escribe', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const petId = await createPet(ana);
      expect((await request(app).get(`/api/pets/${petId}/photo`)).status).toBe(401);
      const noSession = await request(app)
        .put(`/api/pets/${petId}/photo`)
        .set('Origin', TEST_APP_ORIGIN)
        .set('Content-Type', 'image/jpeg')
        .send(jpegImage(512));
      expect(noSession.status).toBe(401);
      const noCsrf = await request(app)
        .put(`/api/pets/${petId}/photo`)
        .set('Cookie', ana.cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('Content-Type', 'image/jpeg')
        .send(jpegImage(512));
      expect(noCsrf.status).toBe(403);
      const otherCsrf = await request(app)
        .put(`/api/pets/${petId}/photo`)
        .set('Cookie', ana.cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('X-CSRF-Token', bea.csrf)
        .set('Content-Type', 'image/jpeg')
        .send(jpegImage(512));
      expect(otherCsrf.status).toBe(403);
      expect(await photoRows()).toBe(0);
    });
  });

  describe('validación del contenido', () => {
    it('rechaza lo que no es JPEG/PNG/WebP aunque se declare image/jpeg, y no guarda nada', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      for (const body of [
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
        Buffer.from('GIF89a......'),
        Buffer.from('texto'),
      ]) {
        expect((await put(ana, petId, body)).status).toBe(400);
      }
      expect((await put(ana, petId, jpegImage(512), 'image/gif')).status).toBe(415);
      expect(await photoRows()).toBe(0);
    });

    it('rechaza no cuadradas, demasiado pequeñas o grandes, y de más de 512 KB (413)', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      for (const image of [pngImage(400, 300), pngImage(16), pngImage(2048)]) {
        expect((await put(ana, petId, image)).status).toBe(400);
      }
      expect((await put(ana, petId, jpegImage(512, 512, PET_PHOTO_MAX_BYTES + 1))).status).toBe(
        413,
      );
      expect(await photoRows()).toBe(0);
      expect((await put(ana, petId, jpegImage(512, 512, PET_PHOTO_MAX_BYTES))).status).toBe(200);
    });

    it('guarda la imagen SIN metadatos aunque llegue con EXIF/GPS', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      const base = jpegImage(512);
      const text = 'Exif\0\0GPSLatitude=40.4';
      const exif = Buffer.from([0xff, 0xe1, 0, 2 + text.length, ...Buffer.from(text, 'latin1')]);
      const dirty = Buffer.concat([base.subarray(0, 2), exif, base.subarray(2)]);
      expect((await put(ana, petId, dirty)).status).toBe(200);
      const stored = await pool.query<{ data: Buffer; byte_size: number }>(
        'SELECT data, byte_size FROM pet_photos WHERE pet_id = $1',
        [petId],
      );
      expect(stored.rows[0]?.data.includes(Buffer.from('GPSLatitude'))).toBe(false);
      expect(stored.rows[0]?.byte_size).toBe(stored.rows[0]?.data.length);
    });
  });

  describe('restricciones de la tabla (última defensa, directamente en SQL)', () => {
    const insert = (
      userId: string,
      petId: string,
      overrides: {
        type?: string;
        size?: number;
        width?: number;
        height?: number;
        data?: Buffer;
      } = {},
    ) => {
      const data = overrides.data ?? Buffer.alloc(100, 1);
      return pool.query(
        `INSERT INTO pet_photos (pet_id, user_id, content_type, byte_size, width, height, data)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          petId,
          userId,
          overrides.type ?? 'image/jpeg',
          overrides.size ?? data.length,
          overrides.width ?? 256,
          overrides.height ?? overrides.width ?? 256,
          data,
        ],
      );
    };

    it('acepta una fila correcta y rechaza tipo, tamaño, dimensiones y byte_size inválidos', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      await expect(insert(ana.id, petId, { type: 'image/gif' })).rejects.toThrow(
        /content_type_check/,
      );
      await expect(insert(ana.id, petId, { size: 99 })).rejects.toThrow(/size_check/);
      await expect(
        insert(ana.id, petId, { data: Buffer.alloc(PET_PHOTO_MAX_BYTES + 1) }),
      ).rejects.toThrow(/size_check/);
      await expect(insert(ana.id, petId, { data: Buffer.alloc(0) })).rejects.toThrow(/size_check/);
      await expect(insert(ana.id, petId, { width: 32 })).rejects.toThrow(/dimensions_check/);
      await expect(insert(ana.id, petId, { width: 2048 })).rejects.toThrow(/dimensions_check/);
      await expect(insert(ana.id, petId, { width: 256, height: 200 })).rejects.toThrow(
        /dimensions_check/,
      );
      expect(await photoRows()).toBe(0);
      await insert(ana.id, petId);
      expect(await photoRows()).toBe(1);
    });

    it('una segunda fila para la misma mascota viola la clave primaria', async () => {
      const ana = await createUser('ana@example.com');
      const petId = await createPet(ana);
      await insert(ana.id, petId);
      await expect(insert(ana.id, petId)).rejects.toThrow(/pet_photos_pkey/);
    });

    it('la clave foránea compuesta impide una fotografía de un usuario sobre la mascota de otro', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const anaPet = await createPet(ana);
      await expect(insert(bea.id, anaPet)).rejects.toThrow(/pet_photos_pet_owner_fkey/);
      await expect(insert(ana.id, '3f2504e0-4f89-41d3-9a0c-0305e82c3301')).rejects.toThrow(
        /pet_photos_pet_owner_fkey/,
      );
    });
  });

  describe('ON DELETE CASCADE', () => {
    it('eliminar la mascota elimina su fotografía y no las de otras', async () => {
      const ana = await createUser('ana@example.com');
      const luna = await createPet(ana);
      const rex = await createPet(ana, 'Rex');
      await put(ana, luna, jpegImage(512));
      await put(ana, rex, jpegImage(256));
      const removed = await request(app)
        .delete(`/api/pets/${luna}`)
        .set('Cookie', ana.cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('X-CSRF-Token', ana.csrf);
      expect(removed.status).toBe(204);
      const left = await pool.query<{ pet_id: string }>('SELECT pet_id FROM pet_photos');
      expect(left.rows.map((row) => row.pet_id)).toEqual([rex]);
    });

    it('eliminar la cuenta elimina las fotografías de sus mascotas', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      await put(ana, await createPet(ana), jpegImage(512));
      await put(bea, await createPet(bea, 'Rex'), jpegImage(512));
      await pool.query('DELETE FROM users WHERE id = $1', [ana.id]);
      const left = await pool.query<{ user_id: string }>('SELECT user_id FROM pet_photos');
      expect(left.rows.map((row) => row.user_id)).toEqual([bea.id]);
    });
  });
});
