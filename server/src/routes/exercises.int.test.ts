import {
  MAX_CUSTOM_EXERCISES_PER_USER,
  exerciseListResponseSchema,
  exerciseResponseSchema,
} from '@dog-training/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createPostgresAuthService } from '../auth/postgresAuthService.js';
import { generateCsrfToken, generateSessionId, hashSessionId } from '../auth/sessionTokens.js';
import { createExerciseRepository } from '../exercises/exerciseRepository.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';

const COOKIE = 'dogapp_sid';

interface TestUser {
  id: string;
  cookie: string;
  csrf: string;
}

const level = (difficulty: string, text = 'x') => ({
  difficulty,
  instructions: `Instrucciones ${text}`,
  successCriteria: `Criterio ${text}`,
});
const custom = (name = 'Mi ejercicio') => ({
  name,
  category: 'correa',
  description: 'Descripción',
  levels: [level('facil', 'f')],
});

// Pruebas contra PostgreSQL de pruebas (openTestPool exige una base *_test y comprueba
// current_database() antes de escribir, y la base debe llevar la marca de base desechable). Requiere la
// migración create-exercises aplicada en esa base (`npm run test:int` la aplica al arrancar con
// globalSetup, o `npm run migrate:up:test`). resetTestDatabase vacía todas las tablas, también el
// catálogo cargado por la migración, así que cada prueba crea sus propios ejercicios globales de prueba.
describe('catálogo de ejercicios con PostgreSQL de pruebas', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;
  let globalIds: { sentado: string; quieto: string };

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

  const insertGlobal = async (slug: string, name: string, position: number): Promise<string> => {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO exercises (slug, category, name, position) VALUES ($1, 'obediencia', $2, $3)
       RETURNING id`,
      [slug, name, position],
    );
    const id = inserted.rows[0]?.id ?? '';
    for (const difficulty of ['avanzado', 'facil', 'intermedio']) {
      await pool.query(
        `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria)
         VALUES ($1, $2, $3, $4)`,
        [id, difficulty, `Instrucciones ${slug} ${difficulty}`, `Criterio ${slug} ${difficulty}`],
      );
    }
    return id;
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
  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;
  const count = async (sql: string, values: unknown[] = []) =>
    (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, values))[0]?.n ?? 0;

  beforeAll(async () => {
    pool = await openTestPool();
    const authService = await createPostgresAuthService(pool);
    app = createApp(
      testAppDeps({
        checkDatabase: async () => true,
        authService,
        exerciseRepository: createExerciseRepository(pool),
      }),
    );
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
    globalIds = {
      sentado: await insertGlobal('sentado', 'Sentado', 1),
      quieto: await insertGlobal('quieto', 'Quieto', 2),
    };
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  describe('listado y consulta', () => {
    it('muestra los predefinidos (con sus niveles ordenados) y después solo los propios', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      await send(ana, 'post', '/api/exercises', custom('Zeta de Ana'));
      await send(ana, 'post', '/api/exercises', custom('Alfa de Ana'));
      await send(bea, 'post', '/api/exercises', custom('Secreto de Bea'));

      const list = exerciseListResponseSchema.parse((await get(ana, '/api/exercises')).body);
      expect(list.exercises.map((e) => `${e.scope}:${e.name}`)).toEqual([
        'global:Sentado',
        'global:Quieto',
        'custom:Alfa de Ana',
        'custom:Zeta de Ana',
      ]);
      expect(list.exercises[0]?.levels.map((l) => l.difficulty)).toEqual([
        'facil',
        'intermedio',
        'avanzado',
      ]);
      // No se expone el propietario ni el slug.
      const text = JSON.stringify(list);
      expect(text).not.toContain(ana.id);
      expect(text).not.toContain('"slug"');
      expect(text).not.toContain('Secreto de Bea');
    });

    it('un ejercicio predefinido es consultable por cualquiera', async () => {
      const ana = await createUser('ana@example.com');
      const response = await get(ana, `/api/exercises/${globalIds.sentado}`);
      expect(response.status).toBe(200);
      expect(exerciseResponseSchema.parse(response.body).exercise).toMatchObject({
        scope: 'global',
        name: 'Sentado',
      });
    });

    it('el ejercicio personalizado de otra persona responde 404 como uno inexistente', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const created = await send(ana, 'post', '/api/exercises', custom('Privado'));
      const id = created.body.exercise.id as string;

      const foreign = await get(bea, `/api/exercises/${id}`);
      const missing = await get(bea, '/api/exercises/0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10');
      expect(foreign.status).toBe(404);
      expect(foreign.body).toEqual(missing.body);
      expect(JSON.stringify(foreign.body)).not.toContain('Privado');
    });
  });

  describe('ejercicios personalizados', () => {
    it('crea con varios niveles (ordenados) a nombre del usuario de la sesión', async () => {
      const ana = await createUser('ana@example.com');
      const response = await send(ana, 'post', '/api/exercises', {
        ...custom(' Giro '),
        levels: [level('avanzado', 'a'), level('facil', 'f'), level('intermedio', 'i')],
      });
      expect(response.status).toBe(201);
      const exercise = exerciseResponseSchema.parse(response.body).exercise;
      expect(exercise).toMatchObject({ scope: 'custom', name: 'Giro', category: 'correa' });
      expect(exercise.levels.map((l) => l.difficulty)).toEqual(['facil', 'intermedio', 'avanzado']);

      const stored = await rows<{ user_id: string | null; slug: string | null }>(
        'SELECT user_id, slug FROM exercises WHERE id = $1',
        [exercise.id],
      );
      expect(stored).toEqual([{ user_id: ana.id, slug: null }]);
    });

    it('edita datos y niveles: conserva el id de los niveles existentes, añade y elimina', async () => {
      const ana = await createUser('ana@example.com');
      const created = await send(ana, 'post', '/api/exercises', {
        ...custom(),
        levels: [level('facil', 'f'), level('intermedio', 'i')],
      });
      const original = exerciseResponseSchema.parse(created.body).exercise;
      const facilId = original.levels.find((l) => l.difficulty === 'facil')?.id;

      const updated = await send(ana, 'put', `/api/exercises/${original.id}`, {
        name: 'Renombrado',
        category: 'soledad',
        levels: [level('facil', 'nuevo'), level('avanzado', 'a')],
      });
      expect(updated.status).toBe(200);
      const exercise = exerciseResponseSchema.parse(updated.body).exercise;
      expect(exercise).toMatchObject({
        id: original.id,
        name: 'Renombrado',
        category: 'soledad',
        description: null,
        createdAt: original.createdAt,
      });
      expect(exercise.levels.map((l) => l.difficulty)).toEqual(['facil', 'avanzado']);
      // El nivel que se mantiene conserva su identificador y recibe los textos nuevos.
      expect(exercise.levels[0]).toMatchObject({
        id: facilId,
        instructions: 'Instrucciones nuevo',
        successCriteria: 'Criterio nuevo',
      });
      expect(await count('exercise_levels WHERE exercise_id = $1', [original.id])).toBe(2);
    });

    it('elimina un ejercicio propio y sus niveles', async () => {
      const ana = await createUser('ana@example.com');
      const id = (await send(ana, 'post', '/api/exercises', custom())).body.exercise.id as string;

      expect((await send(ana, 'delete', `/api/exercises/${id}`)).status).toBe(204);
      expect((await get(ana, `/api/exercises/${id}`)).status).toBe(404);
      expect(await count('exercises WHERE id = $1', [id])).toBe(0);
      expect(await count('exercise_levels WHERE exercise_id = $1', [id])).toBe(0);
    });

    it('respeta el límite de ejercicios personalizados por usuario', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      await pool.query(
        `INSERT INTO exercises (user_id, category, name)
         SELECT $1, 'objetos', 'Ejercicio ' || g FROM generate_series(1, $2) g`,
        [ana.id, MAX_CUSTOM_EXERCISES_PER_USER],
      );
      const blocked = await send(ana, 'post', '/api/exercises', custom());
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe('EXERCISE_LIMIT_REACHED');
      expect(await count('exercises WHERE user_id = $1', [ana.id])).toBe(
        MAX_CUSTOM_EXERCISES_PER_USER,
      );
      // El límite es por usuario y no cuenta los predefinidos.
      expect((await send(bea, 'post', '/api/exercises', custom())).status).toBe(201);
    });
  });

  describe('ejercicios predefinidos: solo lectura', () => {
    it('no se pueden modificar ni eliminar desde la API', async () => {
      const ana = await createUser('ana@example.com');
      const path = `/api/exercises/${globalIds.sentado}`;
      const before = await rows('SELECT * FROM exercises WHERE id = $1', [globalIds.sentado]);
      const levelsBefore = await rows(
        'SELECT * FROM exercise_levels WHERE exercise_id = $1 ORDER BY difficulty',
        [globalIds.sentado],
      );

      const edit = await send(ana, 'put', path, { ...custom('Hackeado'), category: 'obediencia' });
      expect(edit.status).toBe(404);
      expect((await send(ana, 'delete', path)).status).toBe(404);

      expect(await rows('SELECT * FROM exercises WHERE id = $1', [globalIds.sentado])).toEqual(
        before,
      );
      expect(
        await rows('SELECT * FROM exercise_levels WHERE exercise_id = $1 ORDER BY difficulty', [
          globalIds.sentado,
        ]),
      ).toEqual(levelsBefore);
    });

    it('no se puede crear un predefinido enviando scope, slug o userId', async () => {
      const ana = await createUser('ana@example.com');
      for (const extra of [{ scope: 'global' }, { slug: 'nuevo' }, { userId: null }]) {
        const response = await send(ana, 'post', '/api/exercises', { ...custom(), ...extra });
        expect(response.status).toBe(400);
      }
      expect(await count('exercises WHERE user_id IS NULL')).toBe(2);
    });
  });

  describe('aislamiento entre usuarios', () => {
    it('un usuario no puede editar ni eliminar los ejercicios de otro', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const anaExercise = (await send(ana, 'post', '/api/exercises', custom('De Ana'))).body
        .exercise;

      const edit = await send(bea, 'put', `/api/exercises/${anaExercise.id}`, custom('Hackeado'));
      expect(edit.status).toBe(404);
      expect((await send(bea, 'delete', `/api/exercises/${anaExercise.id}`)).status).toBe(404);

      const intact = await get(ana, `/api/exercises/${anaExercise.id}`);
      expect(intact.body.exercise.name).toBe('De Ana');
      expect(await count('exercise_levels WHERE exercise_id = $1', [anaExercise.id])).toBe(1);
    });

    it('eliminar la cuenta elimina sus ejercicios personalizados pero no los predefinidos', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      await send(ana, 'post', '/api/exercises', custom('De Ana'));
      await send(bea, 'post', '/api/exercises', custom('De Bea'));

      await pool.query('DELETE FROM users WHERE id = $1', [ana.id]);

      expect(await count('exercises WHERE user_id = $1', [ana.id])).toBe(0);
      expect(await count('exercises WHERE user_id = $1', [bea.id])).toBe(1);
      expect(await count('exercises WHERE user_id IS NULL')).toBe(2);
    });
  });

  describe('autenticación', () => {
    it('sin sesión, o con una sesión desconocida, no hay acceso', async () => {
      const ana = await createUser('ana@example.com');
      const created = await send(ana, 'post', '/api/exercises', custom());
      const id = created.body.exercise.id as string;
      const fake = `${COOKIE}=${generateSessionId()}`;

      expect((await request(app).get('/api/exercises')).status).toBe(401);
      expect((await request(app).get(`/api/exercises/${id}`).set('Cookie', fake)).status).toBe(401);
      const del = await request(app)
        .delete(`/api/exercises/${id}`)
        .set('Cookie', fake)
        .set('Origin', TEST_APP_ORIGIN)
        .set('X-CSRF-Token', ana.csrf);
      expect(del.status).toBe(401);
      expect(await count('exercises WHERE id = $1', [id])).toBe(1);
    });

    it('el token CSRF de otra sesión no sirve', async () => {
      const ana = await createUser('ana@example.com');
      const bea = await createUser('bea@example.com');
      const response = await request(app)
        .post('/api/exercises')
        .set('Cookie', ana.cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('X-CSRF-Token', bea.csrf)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify(custom()));
      expect(response.status).toBe(403);
      expect(await count('exercises WHERE user_id IS NOT NULL')).toBe(0);
    });
  });

  describe('restricciones de la base de datos (última defensa)', () => {
    it.each([
      [
        'personalizado con slug',
        `INSERT INTO exercises (user_id, slug, category, name) VALUES ($1, 'x', 'correa', 'A')`,
      ],
      ['predefinido sin slug', `INSERT INTO exercises (category, name) VALUES ('correa', 'A')`],
      [
        'slug repetido',
        `INSERT INTO exercises (slug, category, name) VALUES ('sentado', 'correa', 'A')`,
      ],
      [
        'categoría desconocida',
        `INSERT INTO exercises (user_id, category, name) VALUES ($1, 'agilidad', 'A')`,
      ],
      ['nombre vacío', `INSERT INTO exercises (user_id, category, name) VALUES ($1, 'correa', '')`],
      [
        'nombre con espacios en los extremos',
        `INSERT INTO exercises (user_id, category, name) VALUES ($1, 'correa', ' A ')`,
      ],
      [
        'propietario inexistente',
        `INSERT INTO exercises (user_id, category, name) VALUES (gen_random_uuid(), 'correa', 'A')`,
      ],
    ])('rechaza %s', async (_name, sql) => {
      const ana = await createUser('ana@example.com');
      await expect(pool.query(sql, sql.includes('$1') ? [ana.id] : [])).rejects.toThrow();
    });

    it.each([
      [
        'dificultad desconocida',
        `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria) VALUES ($1, 'experto', 'i', 'c')`,
      ],
      [
        'nivel repetido',
        `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria) VALUES ($1, 'facil', 'i', 'c')`,
      ],
      [
        'instrucciones vacías',
        `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria) SELECT $1, 'x', '', 'c'`,
      ],
      [
        'ejercicio inexistente',
        `INSERT INTO exercise_levels (exercise_id, difficulty, instructions, success_criteria) VALUES (gen_random_uuid(), 'facil', 'i', 'c')`,
      ],
    ])('rechaza un nivel con %s', async (_name, sql) => {
      await expect(
        pool.query(sql, sql.includes('$1') ? [globalIds.sentado] : []),
      ).rejects.toThrow();
    });
  });
});
