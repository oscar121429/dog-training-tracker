import type { Pet } from '@dog-training/shared';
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

export const PRIVATE_TEXT = 'Actividad reciente';

// Mascota de ejemplo para las pruebas (datos ficticios).
export const PET: Pet = {
  id: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
  name: 'Luna',
  breed: 'Border collie',
  birthDate: '2022-02-28',
  weightKg: 12.5,
  sex: 'hembra',
  notes: 'Muy activa',
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
};
