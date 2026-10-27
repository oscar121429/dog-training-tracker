import type pg from 'pg';
import { withTransaction } from '../db/transaction.js';
import type { AuthRepositories } from './authService.js';
import { createSessionRepository } from './sessionRepository.js';
import { createUserRepository } from './userRepository.js';
import { createVerificationTokenRepository } from './verificationTokenRepository.js';

// Ejecuta `fn` en una transacción de PostgreSQL con los repositorios ligados a ella (COMMIT si
// termina bien, ROLLBACK si lanza). Lo comparten los servicios de autenticación y de verificación.
export const createPostgresTransactionRunner =
  (pool: pg.Pool) =>
  <T>(fn: (repositories: AuthRepositories) => Promise<T>): Promise<T> =>
    withTransaction(pool, (client) =>
      fn({
        users: createUserRepository(client),
        sessions: createSessionRepository(client),
        verificationTokens: createVerificationTokenRepository(client),
      }),
    );
