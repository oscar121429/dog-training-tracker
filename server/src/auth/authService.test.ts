import { describe, expect, it, vi } from 'vitest';
import {
  createAuthService,
  type AuthRepositories,
  type AuthServiceDeps,
  type PasswordHasher,
} from './authService.js';
import type { SessionRecord, SessionRepository } from './sessionRepository.js';
import { createSessionId, hashSessionId, isValidSessionId } from './sessionTokens.js';
import type { UserCredentials, UserRepository } from './userRepository.js';
import type { VerificationTokenRepository } from './verificationTokenRepository.js';
import { hashVerificationToken, isValidVerificationToken } from './verificationTokens.js';

// ---- Dobles de prueba: sin base de datos, sin Argon2 real ----

const EXPIRES_AT = new Date('2030-07-15T12:00:00.000Z');
const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;

interface Harness {
  deps: AuthServiceDeps;
  events: string[];
  hasher: PasswordHasher & {
    hash: ReturnType<typeof vi.fn>;
    verify: ReturnType<typeof vi.fn>;
    needsRehash: ReturnType<typeof vi.fn>;
  };
  // Repositorios de la transacción y repositorios "sueltos" (fuera de ella).
  txUsers: Mocked<UserRepository>;
  txSessions: Mocked<SessionRepository>;
  txTokens: Mocked<VerificationTokenRepository>;
  users: Mocked<UserRepository>;
  sessions: Mocked<SessionRepository>;
  logError: ReturnType<typeof vi.fn>;
}

type Mocked<T> = { [K in keyof T]: ReturnType<typeof vi.fn> & T[K] };

const createUsersMock = (): Mocked<UserRepository> => ({
  create: vi.fn(async ({ email }) => ({ id: 'user-1', email, createdAt: new Date() })),
  findCredentialsByEmail: vi.fn(async () => null),
  findByEmail: vi.fn(async () => null),
  markEmailVerified: vi.fn(async () => true),
  updatePasswordHash: vi.fn(async () => true),
});

const createTokensMock = (): Mocked<VerificationTokenRepository> => ({
  create: vi.fn(async () => ({ expiresAt: EXPIRES_AT })),
  replaceUnconsumed: vi.fn(async () => ({ issued: true as const, expiresAt: EXPIRES_AT })),
  consume: vi.fn(async () => null),
});

const createSessionsMock = (): Mocked<SessionRepository> => ({
  create: vi.fn(async () => ({ createdAt: new Date(), expiresAt: EXPIRES_AT })),
  findValidByHash: vi.fn(async () => null),
  touch: vi.fn(async () => true),
  deleteByHash: vi.fn(async () => true),
  purgeExpired: vi.fn(async () => 0),
});

// "hash(x)" es el hash simulado de la contraseña x; verificar compara con ese formato.
const createHarness = (overrides: Partial<AuthServiceDeps> = {}): Harness => {
  const events: string[] = [];
  const hasher = {
    hash: vi.fn(async (password: string) => {
      events.push('hash');
      return `hash(${password})`;
    }),
    verify: vi.fn(
      async (storedHash: string, password: string) => storedHash === `hash(${password})`,
    ),
    needsRehash: vi.fn(() => false),
  };
  const users = createUsersMock();
  const sessions = createSessionsMock();
  const txUsers = createUsersMock();
  const txSessions = createSessionsMock();
  const txTokens = createTokensMock();
  const logError = vi.fn();

  const runInTransaction = async <T>(fn: (repositories: AuthRepositories) => Promise<T>) => {
    events.push('tx:begin');
    try {
      const result = await fn({
        users: txUsers,
        sessions: txSessions,
        verificationTokens: txTokens,
      });
      events.push('tx:commit');
      return result;
    } catch (error) {
      events.push('tx:rollback');
      throw error;
    }
  };

  return {
    deps: { users, sessions, runInTransaction, hasher, logError, ...overrides },
    events,
    hasher,
    txUsers,
    txSessions,
    txTokens,
    users,
    sessions,
    logError,
  };
};

const storedUser = (
  password: string,
  overrides: Partial<UserCredentials> = {},
): UserCredentials => ({
  id: 'user-1',
  email: 'ana@example.com',
  passwordHash: `hash(${password})`,
  emailVerified: true,
  ...overrides,
});

const validRecord = (overrides: Partial<SessionRecord> = {}): SessionRecord => ({
  userId: 'user-1',
  email: 'ana@example.com',
  csrfToken: 'csrf-guardado',
  createdAt: new Date('2030-06-15T12:00:00.000Z'),
  lastActivityAt: new Date('2030-06-15T12:00:00.000Z'),
  expiresAt: EXPIRES_AT,
  needsTouch: false,
  ...overrides,
});

const password = 'una-clave-larga-123';

// ---- Inicialización ----

describe('createAuthService: hash señuelo', () => {
  it('calcula el hash señuelo una sola vez, al crear el servicio, con una contraseña aleatoria', async () => {
    const { deps, hasher } = createHarness();
    await createAuthService(deps);

    expect(hasher.hash).toHaveBeenCalledTimes(1);
    expect(hasher.hash.mock.calls[0]?.[0]).toMatch(BASE64URL_43);
  });

  it('usa una contraseña distinta en cada servicio', async () => {
    const first = createHarness();
    const second = createHarness();
    await createAuthService(first.deps);
    await createAuthService(second.deps);
    expect(first.hasher.hash.mock.calls[0]?.[0]).not.toBe(second.hasher.hash.mock.calls[0]?.[0]);
  });

  it('no vuelve a calcularlo en los logins posteriores', async () => {
    const { deps, hasher, users } = createHarness();
    const service = await createAuthService(deps);
    users.findCredentialsByEmail.mockResolvedValue(null);

    await service.login({ email: 'nadie@example.com', password });
    await service.login({ email: 'nadie@example.com', password });

    expect(hasher.hash).toHaveBeenCalledTimes(1);
  });

  it('falla al crear el servicio si no se puede calcular el hash señuelo', async () => {
    const { deps, hasher } = createHarness();
    hasher.hash.mockRejectedValueOnce(new Error('sin memoria'));
    await expect(createAuthService(deps)).rejects.toThrow('sin memoria');
  });
});

// ---- register ----

describe('register', () => {
  const input = { email: 'ana@example.com', password };

  it('rechaza una contraseña común antes de hashear y de abrir la transacción', async () => {
    const { deps, hasher, events } = createHarness({ isCommonPassword: () => true });
    const service = await createAuthService(deps);
    hasher.hash.mockClear();
    events.length = 0;

    const result = await service.register(input);

    expect(result).toEqual({ ok: false, error: 'PASSWORD_TOO_COMMON' });
    expect(hasher.hash).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it('crea el usuario y su token de verificación en la misma transacción y NO crea ninguna sesión', async () => {
    const { deps, txUsers, txSessions, txTokens, users, sessions } = createHarness();
    const service = await createAuthService(deps);

    const result = await service.register(input);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.user).toEqual({ id: 'user-1', email: 'ana@example.com' });
    expect(isValidVerificationToken(result.verificationToken)).toBe(true);
    expect(Object.keys(result).sort()).toEqual(['ok', 'user', 'verificationToken']);

    // Todo ocurre en los repositorios de la transacción, no en los sueltos.
    expect(txUsers.create).toHaveBeenCalledTimes(1);
    expect(txTokens.create).toHaveBeenCalledTimes(1);
    expect(users.create).not.toHaveBeenCalled();
    // Ninguna sesión: la cuenta queda pendiente de verificar el correo.
    expect(txSessions.create).not.toHaveBeenCalled();
    expect(sessions.create).not.toHaveBeenCalled();
  });

  it('hashea la contraseña ANTES de abrir la transacción y guarda solo el hash', async () => {
    const { deps, events, txUsers } = createHarness();
    const service = await createAuthService(deps);
    events.length = 0;

    await service.register(input);

    expect(events).toEqual(['hash', 'tx:begin', 'tx:commit']);
    const created = txUsers.create.mock.calls[0]?.[0];
    expect(created).toEqual({ email: 'ana@example.com', passwordHash: `hash(${password})` });
    expect(created?.passwordHash).not.toBe(password);
  });

  it('guarda el hash del token de verificación, nunca el token en claro', async () => {
    const { deps, txTokens } = createHarness();
    const service = await createAuthService(deps);

    const result = await service.register(input);
    if (!result.ok) throw new Error('el registro debía funcionar');

    const stored = txTokens.create.mock.calls[0]?.[0];
    expect(stored?.tokenHash.equals(hashVerificationToken(result.verificationToken))).toBe(true);
    expect(stored?.tokenHash.toString('base64url')).not.toBe(result.verificationToken);
    expect(stored?.userId).toBe('user-1');
  });

  it('devuelve EMAIL_TAKEN sin crear token ni sesión si el correo ya existe', async () => {
    const { deps, txUsers, txTokens, txSessions } = createHarness();
    txUsers.create.mockResolvedValue(null);
    const service = await createAuthService(deps);

    await expect(service.register(input)).resolves.toEqual({ ok: false, error: 'EMAIL_TAKEN' });
    expect(txTokens.create).not.toHaveBeenCalled();
    expect(txSessions.create).not.toHaveBeenCalled();
  });

  it('no incluye la contraseña ni su hash en el resultado', async () => {
    const { deps } = createHarness();
    const service = await createAuthService(deps);

    const result = await service.register(input);

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(password);
    expect(serialized).not.toContain('hash(');
    expect(serialized).not.toMatch(/passwordHash|password_hash/);
  });

  it('si falla la creación del token, deshace la transacción (sin usuario huérfano) y propaga el error', async () => {
    const { deps, txTokens, events } = createHarness();
    txTokens.create.mockRejectedValue(new Error('fallo de la base de datos'));
    const service = await createAuthService(deps);
    events.length = 0;

    await expect(service.register(input)).rejects.toThrow('fallo de la base de datos');
    expect(events).toEqual(['hash', 'tx:begin', 'tx:rollback']);
  });

  it('si falla el hash, propaga el error sin abrir la transacción', async () => {
    const { deps, hasher, events } = createHarness();
    const service = await createAuthService(deps);
    hasher.hash.mockRejectedValueOnce(new Error('sin memoria'));
    events.length = 0;

    await expect(service.register(input)).rejects.toThrow('sin memoria');
    expect(events).toEqual([]);
  });

  it('genera un token de verificación distinto en cada registro', async () => {
    const { deps } = createHarness();
    const service = await createAuthService(deps);
    const [a, b] = await Promise.all([
      service.register({ email: 'a@example.com', password }),
      service.register({ email: 'b@example.com', password }),
    ]);
    if (!a.ok || !b.ok) throw new Error('los registros debían funcionar');
    expect(a.verificationToken).not.toBe(b.verificationToken);
  });
});

// ---- login ----

describe('login', () => {
  const input = { email: 'ana@example.com', password };

  it('con credenciales correctas devuelve el usuario y una sesión nueva', async () => {
    const { deps, users, sessions } = createHarness();
    users.findCredentialsByEmail.mockResolvedValue(storedUser(password));
    const service = await createAuthService(deps);

    const result = await service.login(input);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.user).toEqual({ id: 'user-1', email: 'ana@example.com' });
    expect(isValidSessionId(result.session.sessionId)).toBe(true);
    expect(sessions.create).toHaveBeenCalledTimes(1);
    const stored = sessions.create.mock.calls[0]?.[0];
    expect(stored?.idHash.equals(hashSessionId(result.session.sessionId))).toBe(true);
    expect(stored?.userId).toBe('user-1');
  });

  it('genera un identificador y un token CSRF nuevos en cada login (anti-fijación)', async () => {
    const { deps, users } = createHarness();
    users.findCredentialsByEmail.mockResolvedValue(storedUser(password));
    const service = await createAuthService(deps);

    const first = await service.login(input);
    const second = await service.login(input);

    if (!first.ok || !second.ok) throw new Error('los logins debían funcionar');
    expect(first.session.sessionId).not.toBe(second.session.sessionId);
    expect(first.session.csrfToken).not.toBe(second.session.csrfToken);
  });

  it('devuelve exactamente el mismo resultado para cuenta inexistente y contraseña incorrecta', async () => {
    const { deps, users, sessions } = createHarness();
    const service = await createAuthService(deps);

    users.findCredentialsByEmail.mockResolvedValueOnce(null);
    const unknownAccount = await service.login({ email: 'nadie@example.com', password });
    users.findCredentialsByEmail.mockResolvedValueOnce(storedUser('otra-clave-distinta'));
    const wrongPassword = await service.login(input);

    expect(unknownAccount).toEqual({ ok: false, error: 'INVALID_CREDENTIALS' });
    expect(wrongPassword).toEqual(unknownAccount);
    expect(sessions.create).not.toHaveBeenCalled();
  });

  it('con cuenta inexistente verifica la contraseña contra el hash señuelo (tiempos equivalentes)', async () => {
    const { deps, hasher, users } = createHarness();
    const service = await createAuthService(deps);
    const decoyHash = await hasher.hash.mock.results[0]?.value;
    users.findCredentialsByEmail.mockResolvedValue(null);

    await service.login({ email: 'nadie@example.com', password });

    expect(hasher.verify).toHaveBeenCalledTimes(1);
    expect(hasher.verify).toHaveBeenCalledWith(decoyHash, password);
  });

  it('con cuenta existente verifica contra el hash guardado, no contra el señuelo', async () => {
    const { deps, hasher, users } = createHarness();
    users.findCredentialsByEmail.mockResolvedValue(storedUser(password));
    const service = await createAuthService(deps);

    await service.login(input);

    expect(hasher.verify).toHaveBeenCalledWith(`hash(${password})`, password);
  });

  it('no actualiza el hash ni crea sesión si la contraseña es incorrecta', async () => {
    const { deps, users, sessions, hasher } = createHarness();
    users.findCredentialsByEmail.mockResolvedValue(storedUser('otra-clave-distinta'));
    hasher.needsRehash.mockReturnValue(true);
    const service = await createAuthService(deps);

    await service.login(input);

    expect(users.updatePasswordHash).not.toHaveBeenCalled();
    expect(sessions.create).not.toHaveBeenCalled();
  });

  describe('actualización del hash (rehash)', () => {
    it('tras un login correcto con parámetros antiguos guarda un hash nuevo de la misma contraseña', async () => {
      const { deps, users, hasher } = createHarness();
      users.findCredentialsByEmail.mockResolvedValue(storedUser(password));
      hasher.needsRehash.mockReturnValue(true);
      const service = await createAuthService(deps);

      const result = await service.login(input);

      expect(result.ok).toBe(true);
      expect(users.updatePasswordHash).toHaveBeenCalledExactlyOnceWith({
        userId: 'user-1',
        expectedHash: `hash(${password})`,
        newHash: `hash(${password})`,
      });
    });

    it('no actualiza el hash si ya cumple la política actual', async () => {
      const { deps, users, hasher } = createHarness();
      users.findCredentialsByEmail.mockResolvedValue(storedUser(password));
      hasher.needsRehash.mockReturnValue(false);
      const service = await createAuthService(deps);

      await service.login(input);

      expect(users.updatePasswordHash).not.toHaveBeenCalled();
    });

    it('si falla la actualización, el login sigue adelante y se registra el fallo sin datos sensibles', async () => {
      const { deps, users, hasher, logError } = createHarness();
      users.findCredentialsByEmail.mockResolvedValue(storedUser(password));
      hasher.needsRehash.mockReturnValue(true);
      users.updatePasswordHash.mockRejectedValue(
        Object.assign(new Error(`fallo con ${password} y hash(${password}) y ana@example.com`), {
          code: '57P01',
        }),
      );
      const service = await createAuthService(deps);

      const result = await service.login(input);

      expect(result.ok).toBe(true);
      expect(logError).toHaveBeenCalledTimes(1);
      const message = String(logError.mock.calls[0]?.[0]);
      expect(message).toContain('Error (57P01)');
      expect(message).not.toContain(password);
      expect(message).not.toContain('hash(');
      expect(message).not.toContain('ana@example.com');
    });

    it('si falla el cálculo del nuevo hash, el login también sigue adelante', async () => {
      const { deps, users, hasher, logError } = createHarness();
      users.findCredentialsByEmail.mockResolvedValue(storedUser(password));
      hasher.needsRehash.mockReturnValue(true);
      const service = await createAuthService(deps);
      hasher.hash.mockRejectedValueOnce(new Error('sin memoria'));

      await expect(service.login(input)).resolves.toMatchObject({ ok: true });
      expect(users.updatePasswordHash).not.toHaveBeenCalled();
      expect(logError).toHaveBeenCalledTimes(1);
    });

    it('si el propio sistema de logging falla, el login sigue adelante', async () => {
      const { deps, users, hasher, logError } = createHarness();
      users.findCredentialsByEmail.mockResolvedValue(storedUser(password));
      hasher.needsRehash.mockReturnValue(true);
      users.updatePasswordHash.mockRejectedValue(new Error('fallo'));
      logError.mockImplementation(() => {
        throw new Error('el logger está roto');
      });
      const service = await createAuthService(deps);

      await expect(service.login(input)).resolves.toMatchObject({ ok: true });
      expect(logError).toHaveBeenCalledTimes(1);
    });

    it('la sesión se crea antes que la actualización del hash', async () => {
      const { deps, users, sessions, hasher } = createHarness();
      users.findCredentialsByEmail.mockResolvedValue(storedUser(password));
      hasher.needsRehash.mockReturnValue(true);
      const order: string[] = [];
      sessions.create.mockImplementation(async () => {
        order.push('session');
        return { createdAt: new Date(), expiresAt: EXPIRES_AT };
      });
      users.updatePasswordHash.mockImplementation(async () => {
        order.push('rehash');
        return true;
      });
      const service = await createAuthService(deps);

      await service.login(input);

      expect(order).toEqual(['session', 'rehash']);
    });
  });

  it('propaga los errores de infraestructura (no los convierte en credenciales inválidas)', async () => {
    const { deps, users, sessions } = createHarness();
    const service = await createAuthService(deps);

    users.findCredentialsByEmail.mockRejectedValueOnce(new Error('base de datos caída'));
    await expect(service.login(input)).rejects.toThrow('base de datos caída');

    users.findCredentialsByEmail.mockResolvedValueOnce(storedUser(password));
    sessions.create.mockRejectedValueOnce(new Error('fallo al crear la sesión'));
    await expect(service.login(input)).rejects.toThrow('fallo al crear la sesión');
  });

  it('no incluye la contraseña ni el hash en el resultado', async () => {
    const { deps, users } = createHarness();
    users.findCredentialsByEmail.mockResolvedValue(storedUser(password));
    const service = await createAuthService(deps);

    const serialized = JSON.stringify(await service.login(input));

    expect(serialized).not.toContain(password);
    expect(serialized).not.toContain('hash(');
  });
});

describe('login: cuenta sin verificar', () => {
  const input = { email: 'ana@example.com', password };
  const unverified = () => storedUser(password, { emailVerified: false });

  it('con la contraseña correcta devuelve EMAIL_NOT_VERIFIED y no crea sesión', async () => {
    const { deps, users, sessions } = createHarness();
    users.findCredentialsByEmail.mockResolvedValue(unverified());
    const service = await createAuthService(deps);

    const result = await service.login(input);

    expect(result).toEqual({ ok: false, error: 'EMAIL_NOT_VERIFIED' });
    expect(sessions.create).not.toHaveBeenCalled();
  });

  it('no actualiza el hash (rehash) de una cuenta sin verificar', async () => {
    const { deps, users, hasher } = createHarness();
    users.findCredentialsByEmail.mockResolvedValue(unverified());
    hasher.needsRehash.mockReturnValue(true);
    const service = await createAuthService(deps);

    await service.login(input);

    expect(users.updatePasswordHash).not.toHaveBeenCalled();
  });

  it('con la contraseña INCORRECTA sigue siendo INVALID_CREDENTIALS: no revela que la cuenta existe ni que está sin verificar', async () => {
    const { deps, users } = createHarness();
    users.findCredentialsByEmail.mockResolvedValue(
      storedUser('otra-clave', { emailVerified: false }),
    );
    const service = await createAuthService(deps);

    await expect(service.login(input)).resolves.toEqual({
      ok: false,
      error: 'INVALID_CREDENTIALS',
    });
  });

  it('una cuenta inexistente sigue siendo INVALID_CREDENTIALS y verifica contra el señuelo', async () => {
    const { deps, users, hasher } = createHarness();
    const service = await createAuthService(deps);
    const decoy = await hasher.hash.mock.results[0]?.value;
    users.findCredentialsByEmail.mockResolvedValue(null);

    await expect(service.login(input)).resolves.toEqual({
      ok: false,
      error: 'INVALID_CREDENTIALS',
    });
    expect(hasher.verify).toHaveBeenCalledWith(decoy, password);
  });

  it('verifica la contraseña (mismo coste) antes de comprobar el estado de verificación', async () => {
    const { deps, users, hasher } = createHarness();
    users.findCredentialsByEmail.mockResolvedValue(unverified());
    const service = await createAuthService(deps);

    await service.login(input);

    expect(hasher.verify).toHaveBeenCalledWith(`hash(${password})`, password);
  });

  it('una cuenta verificada con la contraseña correcta sí obtiene sesión', async () => {
    const { deps, users, sessions } = createHarness();
    users.findCredentialsByEmail.mockResolvedValue(storedUser(password, { emailVerified: true }));
    const service = await createAuthService(deps);

    const result = await service.login(input);

    expect(result.ok).toBe(true);
    expect(sessions.create).toHaveBeenCalledTimes(1);
  });
});

// ---- logout ----

describe('logout', () => {
  it.each([
    undefined,
    null,
    '',
    'corto',
    'A'.repeat(44),
    `${'A'.repeat(42)}B`,
    42,
    {},
    ['A'.repeat(43)],
  ])('con un identificador no válido (%j) no hace nada y no falla', async (value) => {
    const { deps, sessions } = createHarness();
    const service = await createAuthService(deps);

    await expect(service.logout(value)).resolves.toBeUndefined();
    expect(sessions.deleteByHash).not.toHaveBeenCalled();
  });

  it('borra la sesión por el hash del identificador', async () => {
    const { deps, sessions } = createHarness();
    const service = await createAuthService(deps);
    const { id, idHash } = createSessionId();

    await service.logout(id);

    expect(sessions.deleteByHash).toHaveBeenCalledTimes(1);
    expect(sessions.deleteByHash.mock.calls[0]?.[0].equals(idHash)).toBe(true);
  });

  it('es idempotente: no falla si la sesión ya no existe', async () => {
    const { deps, sessions } = createHarness();
    sessions.deleteByHash.mockResolvedValue(false);
    const service = await createAuthService(deps);

    await expect(service.logout(createSessionId().id)).resolves.toBeUndefined();
  });

  it('propaga los errores de infraestructura', async () => {
    const { deps, sessions } = createHarness();
    sessions.deleteByHash.mockRejectedValue(new Error('base de datos caída'));
    const service = await createAuthService(deps);

    await expect(service.logout(createSessionId().id)).rejects.toThrow('base de datos caída');
  });
});

// ---- resolveSession ----

describe('resolveSession', () => {
  it.each([undefined, null, '', 'corto', `${'A'.repeat(42)}B`, 42, {}])(
    'con un identificador no válido (%j) devuelve null sin consultar',
    async (value) => {
      const { deps, sessions } = createHarness();
      const service = await createAuthService(deps);

      await expect(service.resolveSession(value)).resolves.toBeNull();
      expect(sessions.findValidByHash).not.toHaveBeenCalled();
    },
  );

  it('devuelve null si la sesión no existe o no es válida', async () => {
    const { deps, sessions } = createHarness();
    sessions.findValidByHash.mockResolvedValue(null);
    const service = await createAuthService(deps);

    await expect(service.resolveSession(createSessionId().id)).resolves.toBeNull();
    expect(sessions.touch).not.toHaveBeenCalled();
  });

  it('consulta por el hash del identificador', async () => {
    const { deps, sessions } = createHarness();
    const service = await createAuthService(deps);
    const { id, idHash } = createSessionId();

    await service.resolveSession(id);

    expect(sessions.findValidByHash.mock.calls[0]?.[0].equals(idHash)).toBe(true);
  });

  it('devuelve usuario, token CSRF y caducidad, sin escribir si no hace falta actualizar', async () => {
    const { deps, sessions } = createHarness();
    sessions.findValidByHash.mockResolvedValue(validRecord({ needsTouch: false }));
    const service = await createAuthService(deps);

    const resolved = await service.resolveSession(createSessionId().id);

    expect(resolved).toEqual({
      user: { id: 'user-1', email: 'ana@example.com' },
      csrfToken: 'csrf-guardado',
      expiresAt: EXPIRES_AT,
    });
    expect(sessions.touch).not.toHaveBeenCalled();
  });

  it('actualiza la actividad (una vez, con el hash correcto) cuando needsTouch es true', async () => {
    const { deps, sessions } = createHarness();
    sessions.findValidByHash.mockResolvedValue(validRecord({ needsTouch: true }));
    const service = await createAuthService(deps);
    const { id, idHash } = createSessionId();

    const resolved = await service.resolveSession(id);

    expect(resolved?.user.id).toBe('user-1');
    expect(sessions.touch).toHaveBeenCalledTimes(1);
    expect(sessions.touch.mock.calls[0]?.[0].equals(idHash)).toBe(true);
  });

  it('si touch no actualiza nada (p. ej. otra petición ya lo hizo), responde igualmente', async () => {
    const { deps, sessions } = createHarness();
    sessions.findValidByHash.mockResolvedValue(validRecord({ needsTouch: true }));
    sessions.touch.mockResolvedValue(false);
    const service = await createAuthService(deps);

    await expect(service.resolveSession(createSessionId().id)).resolves.not.toBeNull();
  });

  it('no expone el identificador de sesión ni su hash', async () => {
    const { deps, sessions } = createHarness();
    sessions.findValidByHash.mockResolvedValue(validRecord());
    const service = await createAuthService(deps);
    const { id, idHash } = createSessionId();

    const serialized = JSON.stringify(await service.resolveSession(id));

    expect(serialized).not.toContain(id);
    expect(serialized).not.toContain(idHash.toString('base64url'));
    expect(serialized).not.toMatch(/hash/i);
  });

  it('propaga los errores de infraestructura', async () => {
    const { deps, sessions } = createHarness();
    const service = await createAuthService(deps);

    sessions.findValidByHash.mockRejectedValueOnce(new Error('base de datos caída'));
    await expect(service.resolveSession(createSessionId().id)).rejects.toThrow(
      'base de datos caída',
    );

    sessions.findValidByHash.mockResolvedValueOnce(validRecord({ needsTouch: true }));
    sessions.touch.mockRejectedValueOnce(new Error('fallo al actualizar'));
    await expect(service.resolveSession(createSessionId().id)).rejects.toThrow(
      'fallo al actualizar',
    );
  });
});
