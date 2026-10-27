import type pg from 'pg';
import { createPostgresTransactionRunner } from './postgresTransaction.js';
import { createUserRepository } from './userRepository.js';
import {
  createVerificationService,
  type VerificationService,
  type VerificationServiceDeps,
} from './verificationService.js';

// Compone el servicio de verificación con los repositorios reales de PostgreSQL.
export const createPostgresVerificationService = (
  pool: pg.Pool,
  deps: Omit<VerificationServiceDeps, 'users' | 'runInTransaction'>,
): VerificationService =>
  createVerificationService({
    users: createUserRepository(pool),
    runInTransaction: createPostgresTransactionRunner(pool),
    ...deps,
  });
