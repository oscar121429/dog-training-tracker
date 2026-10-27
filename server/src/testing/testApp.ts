import type { AppDependencies } from '../app.js';
import type { AuthService } from '../auth/authService.js';
import { buildHttpConfig } from '../config/http.js';

// Origen y configuración HTTP de desarrollo para las pruebas.
export const TEST_APP_ORIGIN = 'http://localhost:5173';
export const testHttpConfig = buildHttpConfig({ APP_ORIGIN: TEST_APP_ORIGIN });

// Servicio de autenticación para pruebas que no lo usan: cualquier uso inesperado falla de forma
// visible en lugar de devolver datos inventados.
export const createUnusedAuthService = (): AuthService => {
  const unused = async (): Promise<never> => {
    throw new Error('authService no debería usarse en esta prueba');
  };
  return { register: unused, login: unused, logout: unused, resolveSession: unused };
};

// Dependencias completas de createApp para pruebas: solo hay que indicar lo que cambia.
export const testAppDeps = (
  overrides: Partial<AppDependencies> & Pick<AppDependencies, 'checkDatabase'>,
): AppDependencies => ({
  authService: createUnusedAuthService(),
  httpConfig: testHttpConfig,
  ...overrides,
});
