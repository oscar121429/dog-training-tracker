import { useState, type ComponentProps } from 'react';
import { Icon } from './icons';
import { TextField, focusRingClass } from './ui';

// Campo de contraseña con botón para mostrarla u ocultarla. Es un `TextField` normal (mismas etiquetas,
// errores y ayuda) cuyo `type` alterna entre `password` y `text`; no cambia nada de lo que se envía. El
// botón es un interruptor accesible (`aria-pressed`) con nombre propio y sale en el orden de tabulación
// justo después del campo.
type PasswordFieldProps = Omit<ComponentProps<typeof TextField>, 'type' | 'trailing'>;

export const PasswordField = (props: PasswordFieldProps) => {
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      {...props}
      type={visible ? 'text' : 'password'}
      trailing={
        <button
          type="button"
          aria-pressed={visible}
          aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          onClick={() => setVisible((value) => !value)}
          className={`grid size-11 place-items-center rounded-lg text-ink-muted hover:text-ink ${focusRingClass}`}
        >
          <Icon name={visible ? 'eyeOff' : 'eye'} className="size-5" />
        </button>
      }
    />
  );
};
