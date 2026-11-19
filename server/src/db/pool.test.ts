import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_POOL_MAX, createPool } from './pool.js';

// Un pool de pg no abre ninguna conexión hasta que se hace la primera consulta: estas pruebas solo miran la
// configuración y nunca conectan con una base de datos.
const NEON_STYLE_URL =
  'postgresql://usuario:clave@ep-ejemplo-123456.eu-central-1.aws.neon.tech/dogapp_prod?sslmode=verify-full';

const pools: pg.Pool[] = [];
const makePool = (url = NEON_STYLE_URL): pg.Pool => {
  const pool = createPool(url);
  pools.push(pool);
  return pool;
};

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.end()));
});

describe('createPool', () => {
  it('espera hasta 10 s a conectar: cubre la reanudación de una base de datos que escala a cero', () => {
    const pool = makePool();

    expect(pool.options.connectionTimeoutMillis).toBe(10000);
  });

  it('mantiene el resto de su configuración (10 conexiones como máximo; las inactivas se cierran a los 30 s)', () => {
    const pool = makePool();

    expect(pool.options.max).toBe(10);
    expect(pool.options.idleTimeoutMillis).toBe(30000);
  });

  it('las conexiones inactivas se cierran mucho antes que la suspensión de la base de datos (5 min)', () => {
    const pool = makePool();

    expect(pool.options.idleTimeoutMillis ?? 0).toBeLessThan(5 * 60 * 1000);
  });

  it('usa la cadena de conexión tal cual y no impone ssl: el TLS lo decide el sslmode de la URL', () => {
    const pool = makePool();

    expect(pool.options.connectionString).toBe(NEON_STYLE_URL);
    expect(pool.options.ssl).toBeUndefined();
  });

  it('con sslmode=verify-full en la URL, pg activa TLS (la base de datos externa va cifrada)', () => {
    const client = new pg.Client({ connectionString: NEON_STYLE_URL });

    expect(client.ssl).toBeTruthy();
  });

  it('tiene un manejador de errores: un fallo en una conexión inactiva no tumba el proceso', () => {
    const pool = makePool();

    expect(pool.listenerCount('error')).toBeGreaterThanOrEqual(1);
  });

  it('crear el pool no abre ninguna conexión', () => {
    const pool = makePool();

    expect(pool.totalCount).toBe(0);
    expect(pool.idleCount).toBe(0);
  });
});

describe('createPool: tamaño del pool configurable', () => {
  it('sin opciones mantiene las 10 conexiones por defecto', () => {
    expect(DEFAULT_POOL_MAX).toBe(10);
    expect(makePool().options.max).toBe(10);
  });

  it('admite un máximo distinto (p. ej. 5 en Vercel)', () => {
    const pool = createPool(NEON_STYLE_URL, { max: 5 });
    pools.push(pool);

    expect(pool.options.max).toBe(5);
  });

  it.each([0, -1, 1.5, Number.NaN])('rechaza un máximo no válido (%s)', (max) => {
    expect(() => createPool(NEON_STYLE_URL, { max })).toThrow(/entero positivo/);
  });

  it('activa keepAlive para detectar antes las conexiones cortadas', () => {
    expect(makePool().options.keepAlive).toBe(true);
  });
});
