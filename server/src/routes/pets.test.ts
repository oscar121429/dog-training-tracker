import { petListResponseSchema, petResponseSchema, type Pet } from '@dog-training/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { generateCsrfToken, generateSessionId } from '../auth/sessionTokens.js';
import type { PetRepository } from '../pets/petRepository.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { TEST_APP_ORIGIN, testAppDeps } from '../testing/testApp.js';

const USER = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'ana@example.com' };
const PET_ID = '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10';
const COOKIE = 'dogapp_sid';
const SESSION_ID = generateSessionId();
const CSRF = generateCsrfToken();

const PET: Pet = {
  id: PET_ID,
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

const setup = () => {
  const lines: string[] = [];
  const securityLogger = createSecurityLogger({
    info: (line) => lines.push(line),
    warn: (line) => lines.push(line),
  });
  const authService = {
    register: vi.fn<AuthService['register']>(),
    login: vi.fn<AuthService['login']>(),
    logout: vi.fn<AuthService['logout']>(),
    resolveSession: vi.fn<AuthService['resolveSession']>().mockResolvedValue({
      user: USER,
      csrfToken: CSRF,
      expiresAt: new Date(Date.now() + 3600_000),
    }),
  };
  const petRepository = {
    list: vi.fn<PetRepository['list']>().mockResolvedValue([PET]),
    get: vi.fn<PetRepository['get']>().mockResolvedValue(PET),
    create: vi.fn<PetRepository['create']>().mockResolvedValue({ created: true, pet: PET }),
    update: vi.fn<PetRepository['update']>().mockResolvedValue(PET),
    delete: vi.fn<PetRepository['delete']>().mockResolvedValue(true),
  };
  const app = createApp(
    testAppDeps({ checkDatabase: async () => true, authService, petRepository, securityLogger }),
  );
  return { app, authService, petRepository, lines };
};

const cookie = `${COOKIE}=${SESSION_ID}`;

// Peticiones autenticadas: cookie de sesión, Origin y (si cambian estado) token CSRF.
const authedGet = (app: ReturnType<typeof createApp>, path: string) =>
  request(app).get(path).set('Cookie', cookie);

const authedSend = (
  app: ReturnType<typeof createApp>,
  method: 'post' | 'put' | 'delete',
  path: string,
  body?: unknown,
) => {
  const req = request(app)
    [method](path)
    .set('Cookie', cookie)
    .set('Origin', TEST_APP_ORIGIN)
    .set('X-CSRF-Token', CSRF);
  return body === undefined
    ? req
    : req.set('Content-Type', 'application/json').send(JSON.stringify(body));
};

afterEach(() => vi.restoreAllMocks());

describe('/api/pets: autenticación y CSRF', () => {
  it.each([
    ['get', '/api/pets'],
    ['post', '/api/pets'],
    ['get', `/api/pets/${PET_ID}`],
    ['put', `/api/pets/${PET_ID}`],
    ['delete', `/api/pets/${PET_ID}`],
  ] as const)('%s %s sin sesión responde 401 y no toca el repositorio', async (method, path) => {
    const { app, petRepository } = setup();
    const response = await request(app)[method](path).set('Origin', TEST_APP_ORIGIN);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    for (const fn of Object.values(petRepository)) expect(fn).not.toHaveBeenCalled();
  });

  it.each([
    ['post', '/api/pets'],
    ['put', `/api/pets/${PET_ID}`],
    ['delete', `/api/pets/${PET_ID}`],
  ] as const)('%s %s sin token CSRF o con uno incorrecto responde 403', async (method, path) => {
    const { app, petRepository } = setup();
    const base = () =>
      request(app)
        [method](path)
        .set('Cookie', cookie)
        .set('Origin', TEST_APP_ORIGIN)
        .set('Content-Type', 'application/json');
    expect((await base().send('{"name":"A"}')).status).toBe(403);
    expect((await base().set('X-CSRF-Token', 'incorrecto').send('{"name":"A"}')).status).toBe(403);
    expect(petRepository.create).not.toHaveBeenCalled();
    expect(petRepository.update).not.toHaveBeenCalled();
    expect(petRepository.delete).not.toHaveBeenCalled();
  });

  it('rechaza un Origin ajeno en las operaciones que cambian estado', async () => {
    const { app, petRepository } = setup();
    const response = await request(app)
      .post('/api/pets')
      .set('Cookie', cookie)
      .set('Origin', 'https://malo.example')
      .set('X-CSRF-Token', CSRF)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ name: 'A' }));
    expect(response.status).toBe(403);
    expect(petRepository.create).not.toHaveBeenCalled();
  });

  it('las respuestas no se guardan en cachés', async () => {
    const { app } = setup();
    const response = await authedGet(app, '/api/pets');
    expect(response.headers['cache-control']).toMatch(/no-store/);
  });
});

describe('/api/pets: operaciones', () => {
  it('GET lista las mascotas del usuario de la sesión', async () => {
    const { app, petRepository } = setup();
    const response = await authedGet(app, '/api/pets');
    expect(response.status).toBe(200);
    expect(petListResponseSchema.parse(response.body).pets).toEqual([PET]);
    expect(petRepository.list).toHaveBeenCalledWith(USER.id);
  });

  it('POST crea con el propietario de la sesión y datos normalizados', async () => {
    const { app, petRepository } = setup();
    const response = await authedSend(app, 'post', '/api/pets', {
      name: ' Rocky ',
      weightKg: 12.5,
      sex: 'macho',
    });
    expect(response.status).toBe(201);
    expect(petResponseSchema.parse(response.body).pet).toEqual(PET);
    expect(petRepository.create).toHaveBeenCalledWith(USER.id, {
      name: 'Rocky',
      breed: null,
      birthDate: null,
      weightKg: 12.5,
      sex: 'macho',
      notes: null,
    });
  });

  it('POST rechaza un userId en el cuerpo (la identidad sale de la sesión)', async () => {
    const { app, petRepository } = setup();
    const response = await authedSend(app, 'post', '/api/pets', {
      name: 'Rocky',
      userId: 'otro-usuario',
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(petRepository.create).not.toHaveBeenCalled();
  });

  it('POST con datos inválidos responde 400 con detalles por campo y sin reflejar valores', async () => {
    const { app, petRepository, lines } = setup();
    const response = await authedSend(app, 'post', '/api/pets', {
      name: '',
      weightKg: -3,
      birthDate: '2999-01-01',
      sex: 'valor-secreto-xyz',
    });
    expect(response.status).toBe(400);
    const paths = (response.body.error.details as { path: string }[]).map((d) => d.path).sort();
    expect(paths).toEqual(['birthDate', 'name', 'sex', 'weightKg']);
    expect(JSON.stringify(response.body)).not.toContain('valor-secreto-xyz');
    expect(lines.join('')).not.toContain('valor-secreto-xyz');
    expect(petRepository.create).not.toHaveBeenCalled();
  });

  it('POST exige Content-Type JSON', async () => {
    const { app, petRepository } = setup();
    const response = await request(app)
      .post('/api/pets')
      .set('Cookie', cookie)
      .set('Origin', TEST_APP_ORIGIN)
      .set('X-CSRF-Token', CSRF)
      .set('Content-Type', 'text/plain')
      .send('{"name":"A"}');
    expect(response.status).toBe(415);
    expect(petRepository.create).not.toHaveBeenCalled();
  });

  it('POST responde 409 al alcanzar el límite de mascotas', async () => {
    const { app, petRepository } = setup();
    petRepository.create.mockResolvedValue({ created: false, reason: 'limit' });
    const response = await authedSend(app, 'post', '/api/pets', { name: 'Otro' });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('PET_LIMIT_REACHED');
  });

  it('GET /:id devuelve la mascota y consulta con el usuario de la sesión', async () => {
    const { app, petRepository } = setup();
    const response = await authedGet(app, `/api/pets/${PET_ID}`);
    expect(response.status).toBe(200);
    expect(petResponseSchema.parse(response.body).pet.id).toBe(PET_ID);
    expect(petRepository.get).toHaveBeenCalledWith(USER.id, PET_ID);
  });

  it('una mascota inexistente o ajena responde 404 en GET, PUT y DELETE', async () => {
    const { app, petRepository } = setup();
    petRepository.get.mockResolvedValue(null);
    petRepository.update.mockResolvedValue(null);
    petRepository.delete.mockResolvedValue(false);
    expect((await authedGet(app, `/api/pets/${PET_ID}`)).status).toBe(404);
    expect((await authedSend(app, 'put', `/api/pets/${PET_ID}`, { name: 'A' })).status).toBe(404);
    expect((await authedSend(app, 'delete', `/api/pets/${PET_ID}`)).status).toBe(404);
  });

  it('un identificador que no es UUID responde 404 sin consultar la base', async () => {
    const { app, petRepository } = setup();
    expect((await authedGet(app, '/api/pets/no-es-uuid')).status).toBe(404);
    expect((await authedSend(app, 'put', '/api/pets/1', { name: 'A' })).status).toBe(404);
    expect(
      (await authedSend(app, 'delete', '/api/pets/x%27%3B%20DROP%20TABLE%20pets')).status,
    ).toBe(404);
    expect(petRepository.get).not.toHaveBeenCalled();
    expect(petRepository.update).not.toHaveBeenCalled();
    expect(petRepository.delete).not.toHaveBeenCalled();
  });

  it('PUT actualiza con el propietario de la sesión', async () => {
    const { app, petRepository } = setup();
    const response = await authedSend(app, 'put', `/api/pets/${PET_ID}`, {
      name: 'Rocky II',
      notes: 'Alergia al pollo',
    });
    expect(response.status).toBe(200);
    expect(petRepository.update).toHaveBeenCalledWith(USER.id, PET_ID, {
      name: 'Rocky II',
      breed: null,
      birthDate: null,
      weightKg: null,
      sex: null,
      notes: 'Alergia al pollo',
    });
  });

  it('DELETE responde 204 sin cuerpo y elimina con el usuario de la sesión', async () => {
    const { app, petRepository } = setup();
    const response = await authedSend(app, 'delete', `/api/pets/${PET_ID}`);
    expect(response.status).toBe(204);
    expect(response.text).toBe('');
    expect(petRepository.delete).toHaveBeenCalledWith(USER.id, PET_ID);
  });

  it('un fallo del repositorio responde 500 genérico sin detalles internos', async () => {
    const { app, petRepository } = setup();
    petRepository.list.mockRejectedValue(new Error('conexión secreta rota en db.interna'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await authedGet(app, '/api/pets');
    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain('secreta');
    expect(consoleSpy).toHaveBeenCalled();
  });
});
