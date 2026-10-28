import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';

// Utilidades de las pruebas de componentes. Se renderiza la aplicación real (rutas, AuthProvider y
// guardas) y se simula solo la capa de red/servicios.

export const USER = { id: '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10', email: 'ana@example.com' };
export const SESSION = { user: USER, csrfToken: 'csrf-token-de-prueba' };

export const renderApp = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

// Promesa que se resuelve a mano, para observar los estados intermedios (p. ej. "cargando").
export const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

export const PRIVATE_TEXT = 'Progreso de tu perro';
