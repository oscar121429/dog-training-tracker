import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';

// Registro compartido de «cambios sin guardar» entre una pantalla de edición y quien necesita
// preguntarle antes de abandonarla de una forma que el router no ve, como el cierre de sesión (primero se
// cierra la sesión y después se navega, así que `useBlocker` llegaría tarde).
//  - La pantalla se registra con `register`: si tiene cambios (`dirty`) y cómo pedir confirmación (`ask`,
//    que muestra su propio aviso y devuelve true si la persona decide salir).
//  - Quien va a abandonar la pantalla llama a `confirmLeave()` antes: sin pantalla registrada o sin
//    cambios devuelve true al instante; con cambios, devuelve lo que decida la persona.
// Fuera del proveedor (p. ej. las pantallas públicas) no hace nada: `confirmLeave` siempre es true.

export interface UnsavedChangesRegistration {
  dirty: boolean;
  ask: () => Promise<boolean>;
  // Deja de bloquear la navegación: la salida ya está decidida y no hay vuelta atrás (p. ej. la sesión
  // ya se cerró en el servidor y solo falta ir a /login).
  release: () => void;
}

interface UnsavedChangesContextValue {
  register: (registration: UnsavedChangesRegistration | null) => void;
  // true (síncrono) si se puede salir sin preguntar; si no, una promesa con la decisión.
  confirmLeave: () => true | Promise<boolean>;
  release: () => void;
}

const NO_OP: UnsavedChangesContextValue = {
  register: () => {},
  confirmLeave: () => true,
  release: () => {},
};

const UnsavedChangesContext = createContext<UnsavedChangesContextValue>(NO_OP);

export const UnsavedChangesProvider = ({ children }: { children: ReactNode }) => {
  // En una referencia: registrarse o cambiar `dirty` no debe volver a pintar a los consumidores.
  const current = useRef<UnsavedChangesRegistration | null>(null);
  const value = useMemo<UnsavedChangesContextValue>(
    () => ({
      register: (registration) => {
        current.current = registration;
      },
      confirmLeave: () => {
        const registration = current.current;
        return registration?.dirty ? registration.ask() : true;
      },
      release: () => current.current?.release(),
    }),
    [],
  );
  return <UnsavedChangesContext.Provider value={value}>{children}</UnsavedChangesContext.Provider>;
};

export const useUnsavedChanges = (): UnsavedChangesContextValue =>
  useContext(UnsavedChangesContext);
