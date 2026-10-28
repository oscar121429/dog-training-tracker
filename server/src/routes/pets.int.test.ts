import { MAX_PETS_PER_USER, petListResponseSchema, petResponseSchema } from '@dog-training/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createPostgresAuthService } from '../auth/postgresAuthService.js';
import { generateCsrfToken, generateSessionId, hashSessionId } from '../auth/sessionTokens.js';
import { createPetRepository } from '../pets/petRepository.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';

const COOKIE = 'dogapp_sid';

interface TestUser {
  id: string;
  email: string;
  cookie: string;
  csrf: string;
}

// Pruebas contra PostgreSQL de pruebas (openTestPool exige una base *_test y comprueba
// current_database() antes de escribir). Requiere la migración create-pets aplicada en esa base
// (npm run migrate:up:test). Las sesiones se insertan directamente: no se prueba aquí el login.
describe('mascotas con PostgreSQL de pruebas', () => {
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
    return { id, email, cookie: `${COOKIE}=${sessionId}`, csrf };
  };

  const get = (user: TestUser, path: string) => request(app).get(path).set('Cookie', user.cookie);
  const send = (
    user: TestUser,
    method: 'post' | 'put' | 'delete',
    path: string,
    body?: unknown,
  ) => {
    const req = request(app)
      [method](path)
      .set('Cookie', user.cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', user.csrf);
    return body === undefined
      ? req
      : req.set('Content-Type', 'application/json').send(JSON.stringify(body));
  };
  const countPets = async (where = 'TRUE', values: unknown[] = []) =>
    (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM pets WHERE ${where}`, values))
      .rows[0]?.n ?? 0;

  beforeAll(async () => {
    pool = await openTestPool();
    const authService = await createPostgresAuthService(pool);
    app = createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService,
        petRepository: createPetRepository(pool),
      }),
    );
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  describe('CRUD', () => {
    it('crea, lista, consulta, edita y elimina una mascota', async () => {
      const ana = await createUser('ana@example.com');

      const empty = await get(ana, '/api/pets');
      expect(petListResponseSchema.parse(empty.body).pets).toEqual([]);

      const created = await send(ana, 'post', '/api/pets', {
        name: ' Luna ',
        breed: 'Border collie',
        birthDate: '2022-02-28',
        weightKg: 12.35,
        sex: 'hembra',
        notes: 'Muy activa',
      });
      expect(created.status).toBe(201);
      const pet = petResponseSchema.parse(created.body).pet;
      expect(pet).toMatchObject({
        name: 'Luna',
        breed: 'Border collie',
        birthDate: '2022-02-28',
        weightKg: 12.35,
        sex: 'hembra',
        notes: 'Muy activa',
      });
      // El propietario sale de la sesión y no se expone.
      expect(JSON.stringify(created.body)).not.toContain(ana.id);
      expect(await countPets('user_id = $1', [ana.id])).toBe(1);

      const list = await get(ana, '/api/pets');
      expect(petListResponseSchema.parse(list.body).pets.map((p) => p.id)).toEqual([pet.id]);
      expect((await get(ana, `/api/pets/${pet.id}`)).body.pet.name).toBe('Luna');

      const updated = await send(ana, 'put', `/api/pets/${pet.id}`, {
        name: 'Luna II',
        weightKg: 13,
      });
      expect(updated.status).toBe(200);
      expect(updated.body.pet).toMatchObject({
        id: pet.id,
        name: 'Luna II',
        weightKg: 13,
        // PUT reemplaza: los opcionales no enviados vuelven a null.
        breed: null,
        birthDate: null,
        sex: null,
        notes: null,
      });
      expect(new Date(updated.body.pet.updatedAt).getTime()).toBeGreaterThanOrEqual(
        new Date(pet.updatedAt).getTime(),
      );
      expect(updated.body.pet.createdAt).toBe(pet.createdAt);

      expect((await send(ana, 'delete', `/api/pets/${pet.id}`)).status).toBe(204);
      expect((await get(ana, `/api/pets/${pet.id}`)).status).toBe(404);
      expect(await countPets()).toBe(0);
    });

    it('la fecha se devuelve como YYYY-MM-DD sin desfases de zona horaria', async () => {
      const ana = await createUser('ana@example.com');
      for (const birthDate of ['2020-01-01', '2020-12-31', '2024-02-29']) {
        const created = await send(ana, 'post', '/api/pets', { name: 'A', birthDate });
        expect(created.body.pet.birthDate).toBe(birthDate);
      }
    });

    it('lista ordenada por nombre sin distinguir mayúsculas', async () => {
      const ana = await createUser('ana@example.com');
      for (const name of ['zeus', 'Bruno', 'alma']) await send(ana, 'post', '/api/pets', { name });
      const list = await get(ana, '/api/pets');
      expect(list.body.pets.map((p: { name: string }) => p.name)).toEqual([
        'alma',
        'Bruno',
        'zeus',
      ]);
    });

    it('respeta el límite de mascotas por usuario', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      await pool.query(
        `INSERT INTO pets (user_id, name) SELECT $1, 'Perro ' || g FROM generate_series(1, $2) g`,
        [ana.id, MAX_PETS_PER_USER],
      );
      const blocked = await send(ana, 'post', '/api/pets', { name: 'Uno más' });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe('PET_LIMIT_REACHED');
      expect(await countPets('user_id = $1', [ana.id])).toBe(MAX_PETS_PER_USER);
      // El límite es por usuario.
      expect((await send(bea, 'post', '/api/pets', { name: 'Hola' })).status).toBe(201);
    });
  });

  describe('aislamiento entre usuarios', () => {
    it('un usuario no puede ver, modificar ni eliminar las mascotas de otro', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const anaPet = (await send(ana, 'post', '/api/pets', { name: 'De Ana', notes: 'privado' }))
        .body.pet;

      // Bea no la ve en su listado ni la puede consultar.
      expect((await get(bea, '/api/pets')).body.pets).toEqual([]);
      const read = await get(bea, `/api/pets/${anaPet.id}`);
      expect(read.status).toBe(404);
      expect(JSON.stringify(read.body)).not.toContain('privado');

      // Ni modificarla ni eliminarla: mismo 404 que una inexistente.
      const edit = await send(bea, 'put', `/api/pets/${anaPet.id}`, { name: 'Hackeada' });
      expect(edit.status).toBe(404);
      expect((await send(bea, 'delete', `/api/pets/${anaPet.id}`)).status).toBe(404);
      const missing = await send(bea, 'delete', '/api/pets/0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10');
      expect(missing.body).toEqual((await send(bea, 'delete', `/api/pets/${anaPet.id}`)).body);

      // La mascota de Ana sigue intacta.
      const intact = await get(ana, `/api/pets/${anaPet.id}`);
      expect(intact.body.pet).toMatchObject({ name: 'De Ana', notes: 'privado' });
    });

    it('un userId en el cuerpo no permite crear mascotas a nombre de otro', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const response = await send(bea, 'post', '/api/pets', { name: 'Intruso', userId: ana.id });
      expect(response.status).toBe(400);
      expect(await countPets()).toBe(0);
    });

    it('cada usuario solo ve sus propias mascotas en el listado', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      await send(ana, 'post', '/api/pets', { name: 'De Ana' });
      await send(bea, 'post', '/api/pets', { name: 'De Bea 1' });
      await send(bea, 'post', '/api/pets', { name: 'De Bea 2' });
      expect((await get(ana, '/api/pets')).body.pets).toHaveLength(1);
      expect((await get(bea, '/api/pets')).body.pets).toHaveLength(2);
    });

    it('eliminar la cuenta elimina sus mascotas (ON DELETE CASCADE) y no las ajenas', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      await send(ana, 'post', '/api/pets', { name: 'De Ana' });
      await send(bea, 'post', '/api/pets', { name: 'De Bea' });
      await pool.query('DELETE FROM users WHERE id = $1', [ana.id]);
      expect(await countPets('user_id = $1', [ana.id])).toBe(0);
      expect(await countPets('user_id = $1', [bea.id])).toBe(1);
    });
  });

  describe('autenticación', () => {
    it('sin sesión, o con una sesión desconocida, no hay acceso', async () => {
      const ana = await createUser('ana@example.com');
      const pet = (await send(ana, 'post', '/api/pets', { name: 'De Ana' })).body.pet;
      expect((await request(app).get('/api/pets')).status).toBe(401);
      const fake = `${COOKIE}=${generateSessionId()}`;
      expect((await request(app).get(`/api/pets/${pet.id}`).set('Cookie', fake)).status).toBe(401);
      const del = await request(app)
        .delete(`/api/pets/${pet.id}`)
        .set('Cookie', fake)
        .set('Origin', TEST_APP_ORIGIN)
        .set('X-CSRF-Token', ana.csrf);
      expect(del.status).toBe(401);
      expect(await countPets()).toBe(1);
    });

    it('el token CSRF de otra sesión no sirve', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const response = await request(app)
        .post('/api/pets')
        .set('Cookie', ana.cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('X-CSRF-Token', bea.csrf)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ name: 'A' }));
      expect(response.status).toBe(403);
      expect(await countPets()).toBe(0);
    });
  });

  describe('restricciones de la base de datos (última defensa)', () => {
    it.each([
      ['nombre vacío', `INSERT INTO pets (user_id, name) VALUES ($1, '')`],
      [
        'nombre con espacios en los extremos',
        `INSERT INTO pets (user_id, name) VALUES ($1, ' x ')`,
      ],
      ['peso cero', `INSERT INTO pets (user_id, name, weight_kg) VALUES ($1, 'A', 0)`],
      ['peso excesivo', `INSERT INTO pets (user_id, name, weight_kg) VALUES ($1, 'A', 151)`],
      ['sexo desconocido', `INSERT INTO pets (user_id, name, sex) VALUES ($1, 'A', 'otro')`],
      [
        'fecha anterior a 1990',
        `INSERT INTO pets (user_id, name, birth_date) VALUES ($1, 'A', '1989-12-31')`,
      ],
      [
        'propietario inexistente',
        `INSERT INTO pets (user_id, name) VALUES (gen_random_uuid(), 'A')`,
      ],
    ])('rechaza %s', async (_name, sql) => {
      const ana = await createUser('ana@example.com');
      const values = sql.includes('$1') ? [ana.id] : [];
      await expect(pool.query(sql, values)).rejects.toThrow();
    });
  });
});
