import { trainingStatsResponseSchema } from '@dog-training/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { generateCsrfToken, generateSessionId } from '../auth/sessionTokens.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { testAppDeps } from '../testing/testApp.js';
import type { TrainingLogRepository } from '../trainingLogs/trainingLogRepository.js';

const USER = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'ana@example.com' };
const PET_ID = '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10';
const EXERCISE_ID = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const SESSION_ID = generateSessionId();
const CSRF = generateCsrfToken();
const STATS_PATH = `/api/pets/${PET_ID}/stats`;

const DATA = {
  series: [
    { date: '2026-10-28', averageScore: 0, scoreCount: 1 },
    { date: '2026-10-29', averageScore: 2.5, scoreCount: 2 },
    { date: '2026-11-02', averageScore: 4, scoreCount: 1 },
  ],
  weeks: [
    { weekStart: '2026-10-26', activeDays: 2, scoreCount: 3, averageScore: 1.67 },
    { weekStart: '2026-11-02', activeDays: 1, scoreCount: 1, averageScore: 4 },
  ],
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
  const trainingLogRepository = {
    list: vi.fn<TrainingLogRepository['list']>(),
    get: vi.fn<TrainingLogRepository['get']>(),
    create: vi.fn<TrainingLogRepository['create']>(),
    update: vi.fn<TrainingLogRepository['update']>(),
    findLevelExerciseId: vi.fn<TrainingLogRepository['findLevelExerciseId']>(),
    delete: vi.fn<TrainingLogRepository['delete']>(),
    getStats: vi.fn<TrainingLogRepository['getStats']>().mockResolvedValue(DATA),
  };
  const app = createApp(
    testAppDeps({
      checkDatabase: async () => true,
      authService,
      trainingLogRepository,
      securityLogger,
    }),
  );
  return { app, trainingLogRepository, authService, lines };
};

const cookie = `dogapp_sid=${SESSION_ID}`;
const authedGet = (app: ReturnType<typeof createApp>, path: string) =>
  request(app).get(path).set('Cookie', cookie);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('GET /api/pets/:petId/stats: autenticación', () => {
  it('sin sesión responde 401 y no toca el repositorio', async () => {
    const { app, trainingLogRepository } = setup();
    const response = await request(app).get(STATS_PATH);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(trainingLogRepository.getStats).not.toHaveBeenCalled();
  });

  it('la respuesta no se guarda en cachés', async () => {
    const { app } = setup();
    expect((await authedGet(app, STATS_PATH)).headers['cache-control']).toMatch(/no-store/);
  });

  it('es de solo lectura: POST, PUT y DELETE no existen en esta ruta', async () => {
    const { app, trainingLogRepository } = setup();
    for (const method of ['post', 'put', 'delete'] as const) {
      const response = await request(app)
        [method](STATS_PATH)
        .set('Cookie', cookie)
        .set('Origin', 'http://localhost:5173')
        .set('X-CSRF-Token', CSRF)
        .set('Content-Type', 'application/json')
        .send('{}');
      expect(response.status).toBe(404);
    }
    expect(trainingLogRepository.getStats).not.toHaveBeenCalled();
  });
});

describe('GET /api/pets/:petId/stats: operación', () => {
  it('devuelve 200 con evolución y resumen semanal que cumplen el contrato', async () => {
    const { app } = setup();
    const response = await authedGet(app, `${STATS_PATH}?from=2026-10-26&to=2026-11-04`);
    expect(response.status).toBe(200);
    const { stats } = trainingStatsResponseSchema.parse(response.body);
    expect(stats.from).toBe('2026-10-26');
    expect(stats.to).toBe('2026-11-04');
    expect(stats.series).toEqual(DATA.series);
    expect(stats.weeks).toEqual(DATA.weeks);
    // El 0 se conserva como puntuación real y no se rellenan los días sin registros.
    expect(stats.series.map((p) => p.date)).not.toContain('2026-10-30');
  });

  it('el usuario sale de la sesión y la consulta se limita a la mascota de la ruta', async () => {
    const { app, trainingLogRepository } = setup();
    await authedGet(app, `${STATS_PATH}?from=2026-10-26&to=2026-11-04`);
    expect(trainingLogRepository.getStats).toHaveBeenCalledWith(USER.id, {
      petId: PET_ID,
      from: '2026-10-26',
      to: '2026-11-04',
    });
  });

  it('pasa los filtros de ejercicio y de turno al repositorio', async () => {
    const { app, trainingLogRepository } = setup();
    const response = await authedGet(
      app,
      `${STATS_PATH}?from=2026-10-26&to=2026-11-04&exerciseId=${EXERCISE_ID}&shift=noche`,
    );
    expect(response.status).toBe(200);
    expect(trainingLogRepository.getStats).toHaveBeenCalledWith(USER.id, {
      petId: PET_ID,
      from: '2026-10-26',
      to: '2026-11-04',
      exerciseId: EXERCISE_ID,
      shift: 'noche',
    });
  });

  it('un userId enviado en la consulta se rechaza (la identidad solo sale de la sesión)', async () => {
    const { app, trainingLogRepository } = setup();
    const response = await authedGet(app, `${STATS_PATH}?userId=${USER.id}`);
    expect(response.status).toBe(400);
    expect(trainingLogRepository.getStats).not.toHaveBeenCalled();
  });

  it('sin parámetros usa los últimos 30 días hasta hoy en Europe/Madrid', async () => {
    // 23:30 UTC del 3 de noviembre ya es el día 4 en Madrid.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-03T23:30:00Z') });
    const { app, trainingLogRepository } = setup();
    const response = await authedGet(app, STATS_PATH);
    expect(response.status).toBe(200);
    expect(trainingLogRepository.getStats).toHaveBeenCalledWith(USER.id, {
      petId: PET_ID,
      from: '2026-10-05',
      to: '2026-11-04',
    });
    expect(response.body.stats).toMatchObject({ from: '2026-10-05', to: '2026-11-04' });
  });

  it('con solo `from` el final es hoy; con solo `to` el inicio es 30 días antes', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-04T12:00:00Z') });
    const { app, trainingLogRepository } = setup();
    await authedGet(app, `${STATS_PATH}?from=2026-09-01`);
    expect(trainingLogRepository.getStats).toHaveBeenLastCalledWith(USER.id, {
      petId: PET_ID,
      from: '2026-09-01',
      to: '2026-11-04',
    });
    await authedGet(app, `${STATS_PATH}?to=2026-09-30`);
    expect(trainingLogRepository.getStats).toHaveBeenLastCalledWith(USER.id, {
      petId: PET_ID,
      from: '2026-08-31',
      to: '2026-09-30',
    });
  });

  it('sin resultados responde 200 con listas vacías, sin ceros inventados', async () => {
    const { app, trainingLogRepository } = setup();
    trainingLogRepository.getStats.mockResolvedValue({ series: [], weeks: [] });
    const response = await authedGet(app, `${STATS_PATH}?from=2026-10-26&to=2026-11-04`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      stats: { from: '2026-10-26', to: '2026-11-04', series: [], weeks: [] },
    });
  });
});

describe('GET /api/pets/:petId/stats: mascota o ejercicio no accesibles (404)', () => {
  it('una mascota inexistente o de otra persona responde 404', async () => {
    const { app, trainingLogRepository } = setup();
    trainingLogRepository.getStats.mockResolvedValue(null);
    const response = await authedGet(app, STATS_PATH);
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    // Ningún dato de la mascota en la respuesta.
    expect(JSON.stringify(response.body)).not.toContain(PET_ID);
  });

  it('un ejercicio no accesible responde el mismo 404', async () => {
    const { app, trainingLogRepository } = setup();
    trainingLogRepository.getStats.mockResolvedValue(null);
    const response = await authedGet(app, `${STATS_PATH}?exerciseId=${EXERCISE_ID}`);
    expect(response.status).toBe(404);
    expect(response.body.error.message).toBe('Mascota o ejercicio no encontrado');
  });

  it('un petId que no es UUID responde 404 sin consultar', async () => {
    const { app, trainingLogRepository } = setup();
    expect((await authedGet(app, '/api/pets/no-es-uuid/stats')).status).toBe(404);
    expect(trainingLogRepository.getStats).not.toHaveBeenCalled();
  });
});

describe('GET /api/pets/:petId/stats: validación de la consulta (400)', () => {
  it.each([
    ['una fecha inexistente', '?from=2026-02-30'],
    ['otro formato', '?to=30/10/2026'],
    ['sin ceros', '?from=2026-1-1'],
    ['un ejercicio que no es UUID', '?exerciseId=abc'],
    ['un turno desconocido', '?shift=madrugada'],
    ['un campo desconocido', '?limit=5'],
    ['un parámetro repetido', '?shift=casa&shift=tarde'],
    ['desde posterior a hasta', '?from=2026-11-04&to=2026-10-01'],
    ['un intervalo de más de 366 días', '?from=2025-01-01&to=2026-11-04'],
  ])('rechaza %s y no toca el repositorio', async (_name, query) => {
    const { app, trainingLogRepository } = setup();
    const response = await authedGet(app, `${STATS_PATH}${query}`);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(trainingLogRepository.getStats).not.toHaveBeenCalled();
  });

  it('un `from` posterior a hoy (sin `to`) es un intervalo invertido: 400', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-04T12:00:00Z') });
    const { app, trainingLogRepository } = setup();
    const response = await authedGet(app, `${STATS_PATH}?from=2026-12-01`);
    expect(response.status).toBe(400);
    expect(response.body.error.details[0].path).toBe('from');
    expect(trainingLogRepository.getStats).not.toHaveBeenCalled();
  });

  it('un `to` muy antiguo sin `from` es válido (el inicio por defecto va 30 días antes)', async () => {
    const { app } = setup();
    expect((await authedGet(app, `${STATS_PATH}?to=2020-01-31`)).status).toBe(200);
  });

  it('los detalles no incluyen el valor enviado y se registra validation_failed', async () => {
    const { app, lines } = setup();
    const response = await authedGet(app, `${STATS_PATH}?from=valor-secreto-123`);
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).not.toContain('valor-secreto-123');
    expect(lines.some((line) => line.includes('validation_failed'))).toBe(true);
    expect(lines.join('')).not.toContain('valor-secreto-123');
  });
});

describe('GET /api/pets/:petId/stats: errores', () => {
  it('un fallo del repositorio es un 500 genérico sin detalles internos', async () => {
    const { app, trainingLogRepository } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    trainingLogRepository.getStats.mockRejectedValue(
      new Error('relation "training_logs" does not exist'),
    );
    const response = await authedGet(app, STATS_PATH);
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('training_logs');
  });
});
