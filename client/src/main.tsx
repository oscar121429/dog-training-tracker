// DEBE ser el primer import: configura Zod antes de que ningún módulo construya esquemas (ver
// shared/src/jitless.ts). Evita la violación `script-src eval` de la CSP. No reordenar.
import '@dog-training/shared/jitless';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { App } from './App';
import './index.css';

// Router de datos (necesario para `useBlocker`). Se crea una sola vez, a nivel de módulo: fuera de React
// y de StrictMode, para que no se recree al montar. Las rutas siguen definidas en App.tsx (rutas
// descendientes bajo el comodín).
const router = createBrowserRouter([{ path: '*', element: <App /> }]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);

