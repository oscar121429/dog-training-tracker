import { randomBytes } from 'node:crypto';
import type { LoginRequest, RegisterRequest } from '@dog-training/shared';
import { isCommonPassword } from './commonPasswords.js';
import { hashPassword, needsRehash, verifyPassword } from './passwordHasher.js';
import type { SessionRepository } from './sessionRepository.js';
import {
  createSessionId,
  generateCsrfToken,
  hashSessionId,
  isValidSessionId,
  type NewSessionId,
} from './sessionTokens.js';
import type { UserRepository } from './userRepository.js';
import type { VerificationTokenRepository } from './verificationTokenRepository.js';
import { generateVerificationToken, hashVerificationToken } from './verificationTokens.js';

// Servicio de autenticación: sin Express, cookies ni CSRF HTTP. Los resultados esperados (correo
// repetido, credenciales inválidas, contraseña común) son valores devueltos; los fallos de
// infraestructura (base de datos caída, etc.) se propagan como excepciones.

export interface AuthUser {
  id: string;
  email: string;
}

// El identificador en claro (sessionId) solo sale del servicio aquí, al crear la sesión, para que una
// futura capa HTTP lo convierta en cookie. En la base de datos solo existe su hash.
export interface IssuedSession {
  sessionId: string;
  csrfToken: string;
  expiresAt: Date;
}

// El registro NO crea sesión: la cuenta queda pendiente de verificar el correo. El token de
// verificación en claro solo sale del servicio aquí, para enviarlo por correo (en la base de datos
// solo existe su hash); quien lo reciba no debe registrarlo ni devolverlo en ninguna respuesta.
export type RegisterResult =
  | { ok: true; user: AuthUser; verificationToken: string }
  | { ok: false; error: 'EMAIL_TAKEN' | 'PASSWORD_TOO_COMMON' };

// EMAIL_NOT_VERIFIED solo se devuelve cuando la contraseña ES correcta (nunca para credenciales
// erróneas ni cuentas inexistentes, que siguen siendo INVALID_CREDENTIALS) y no crea sesión.
export type LoginResult =
  | { ok: true; user: AuthUser; session: IssuedSession }
  | { ok: false; error: 'INVALID_CREDENTIALS' | 'EMAIL_NOT_VERIFIED' };

export interface ResolvedSession {
  user: AuthUser;
  csrfToken: string;
  expiresAt: Date;
}

export interface AuthService {
  // Recibe datos ya validados con los esquemas de @dog-training/shared (correo normalizado).
  register(input: RegisterRequest): Promise<RegisterResult>;
  login(input: LoginRequest): Promise<LoginResult>;
  // Idempotente: un identificador inválido o inexistente no es un error.
  logout(sessionId: unknown): Promise<void>;
  // null si el identificador no es válido o la sesión no existe/ha caducado.
  resolveSession(sessionId: unknown): Promise<ResolvedSession | null>;
}

export interface AuthRepositories {
  users: UserRepository;
  sessions: SessionRepository;
  verificationTokens: VerificationTokenRepository;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(storedHash: string, password: string): Promise<boolean>;
  needsRehash(storedHash: string): boolean;
}

export interface AuthServiceDeps {
  // Lecturas y escrituras sueltas, fuera de transacción.
  users: UserRepository;
  sessions: SessionRepository;
  // Ejecuta `fn` en una transacción con repositorios ligados a ella (COMMIT/ROLLBACK).
  runInTransaction<T>(fn: (repositories: AuthRepositories) => Promise<T>): Promise<T>;
  // Los siguientes se pueden sustituir en los tests; por defecto se usan los módulos reales.
  hasher?: PasswordHasher;
  isCommonPassword?: (password: string) => boolean;
  createSessionId?: () => NewSessionId;
  generateCsrfToken?: () => string;
  generateVerificationToken?: () => string;
  // Recibe mensajes sin datos sensibles. Un fallo del logger nunca interrumpe la autenticación.
  logError?: (message: string) => void;
}

const defaultHasher: PasswordHasher = {
  hash: hashPassword,
  verify: verifyPassword,
  needsRehash,
};

// Solo el tipo de error y su código (si lo tiene): nunca el mensaje, que podría incluir datos.
const describeError = (error: unknown): string => {
  if (!(error instanceof Error)) return 'error desconocido';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? `${error.name} (${code})` : error.name;
};

// Es asíncrona porque calcula una vez, al crear el servicio, el hash señuelo del login.
export const createAuthService = async (deps: AuthServiceDeps): Promise<AuthService> => {
  const hasher = deps.hasher ?? defaultHasher;
  const checkCommonPassword = deps.isCommonPassword ?? isCommonPassword;
  const newSessionId = deps.createSessionId ?? createSessionId;
  const newCsrfToken = deps.generateCsrfToken ?? generateCsrfToken;
  const newVerificationToken = deps.generateVerificationToken ?? generateVerificationToken;

  const logError = (message: string): void => {
    try {
      (deps.logError ?? ((text: string) => console.error(text)))(message);
    } catch {
      // Un fallo al registrar no debe afectar a la autenticación.
    }
  };

  // Hash señuelo: se verifica cuando el correo no existe para que ese login tarde lo mismo que uno
  // con contraseña incorrecta. Contraseña aleatoria que no se guarda ni se registra en ningún sitio.
  const decoyHash = await hasher.hash(randomBytes(32).toString('base64url'));

  const issueSession = async (
    sessions: SessionRepository,
    userId: string,
  ): Promise<IssuedSession> => {
    const { id, idHash } = newSessionId();
    const csrfToken = newCsrfToken();
    const { expiresAt } = await sessions.create({ idHash, userId, csrfToken });
    return { sessionId: id, csrfToken, expiresAt };
  };

  return {
    async register({ email, password }) {
      // 1. Contraseña común: se rechaza antes de hashear y de tocar la base de datos.
      if (checkCommonPassword(password)) return { ok: false, error: 'PASSWORD_TOO_COMMON' };

      // 2. Argon2id fuera de la transacción: no se retiene una conexión del pool durante el cálculo.
      const passwordHash = await hasher.hash(password);

      // 3. Usuario (sin verificar) y token de verificación son atómicos: si algo falla no queda un
      //    usuario sin token. No se crea ninguna sesión.
      return deps.runInTransaction<RegisterResult>(async ({ users, verificationTokens }) => {
        const user = await users.create({ email, passwordHash });
        if (!user) return { ok: false, error: 'EMAIL_TAKEN' };
        const verificationToken = newVerificationToken();
        await verificationTokens.create({
          tokenHash: hashVerificationToken(verificationToken),
          userId: user.id,
        });
        return { ok: true, user: { id: user.id, email: user.email }, verificationToken };
      });
    },

    async login({ email, password }) {
      const credentials = await deps.users.findCredentialsByEmail(email);

      // Siempre se verifica un hash (el real o el señuelo) y ambos fallos devuelven lo mismo.
      const valid = await hasher.verify(credentials?.passwordHash ?? decoyHash, password);
      if (!credentials || !valid) return { ok: false, error: 'INVALID_CREDENTIALS' };

      // Contraseña correcta pero correo sin verificar: no hay sesión ni rehash. Es el único caso en
      // que la respuesta difiere, y solo lo ve quien conoce la contraseña.
      if (!credentials.emailVerified) return { ok: false, error: 'EMAIL_NOT_VERIFIED' };

      // Identificador nuevo en cada login (anti-fijación de sesión).
      const session = await issueSession(deps.sessions, credentials.id);

      // Si los parámetros de Argon2 han cambiado, se actualiza el hash, solo tras verificar la
      // contraseña. Es un mantenimiento: si falla, el login ya es correcto y sigue adelante.
      if (hasher.needsRehash(credentials.passwordHash)) {
        try {
          const newHash = await hasher.hash(password);
          await deps.users.updatePasswordHash({
            userId: credentials.id,
            expectedHash: credentials.passwordHash,
            newHash,
          });
        } catch (error) {
          logError(
            `No se pudo actualizar el hash de contraseña tras el login: ${describeError(error)}`,
          );
        }
      }

      return { ok: true, user: { id: credentials.id, email: credentials.email }, session };
    },

    async logout(sessionId) {
      if (!isValidSessionId(sessionId)) return;
      await deps.sessions.deleteByHash(hashSessionId(sessionId));
    },

    async resolveSession(sessionId) {
      if (!isValidSessionId(sessionId)) return null;
      const idHash = hashSessionId(sessionId);

      const record = await deps.sessions.findValidByHash(idHash);
      if (!record) return null;

      // A lo sumo una escritura cada 5 minutos por sesión. touch() no amplía la caducidad absoluta
      // ni reactiva sesiones caducadas; si la sesión caducó justo después de leerla, simplemente no
      // actualiza y esta petición (que ya era válida al leerla) termina con normalidad.
      if (record.needsTouch) await deps.sessions.touch(idHash);

      return {
        user: { id: record.userId, email: record.email },
        csrfToken: record.csrfToken,
        expiresAt: record.expiresAt,
      };
    },
  };
};
