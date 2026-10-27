import type pg from 'pg';
import { createAuthService, type AuthService, type AuthServiceDeps } from './authService.js';
import { createPostgresTransactionRunner } from './postgresTransaction.js';
import { createSessionRepository } from './sessionRepository.js';
import { createUserRepository } from './userRepository.js';

// Compone el servicio con los repositorios reales de PostgreSQL. `overrides` permite sustituir piezas
// concretas (p. ej. el generador de identificadores) en las pruebas.
export const createPostgresAuthService = (
  pool: pg.Pool,
  overrides: Partial<Omit<AuthServiceDeps, 'users' | 'sessions' | 'runInTransaction'>> = {},
): Promise<AuthService> =>
  createAuthService({
    users: createUserRepository(pool),
    sessions: createSessionRepository(pool),
    runInTransaction: createPostgresTransactionRunner(pool),
    ...overrides,
  });
