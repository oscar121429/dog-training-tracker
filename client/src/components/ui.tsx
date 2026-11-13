import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

// Piezas visuales compartidas por las páginas. Tailwind con los tokens de marca de index.css (botón
// principal verde de marca) y la paleta slate para el resto, que migrará poco a poco.

// Anillo de foco único para toda la aplicación: verde de marca (6,5:1 sobre blanco). Los controles de
// formulario usan el mismo color con un desplazamiento menor.
export const focusRingClass =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';
const controlFocusClass =
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700';

// Piezas de los botones. `Button` / `ButtonLink` (Button.tsx) las combinan por variante y tamaño; `buttonClass`
// y `secondaryButtonClass` siguen siendo la forma de dar estilo de botón a un enlace o a un `<button>` suelto.
export const buttonBaseClass = `inline-flex items-center justify-center rounded-lg font-semibold transition ${focusRingClass} disabled:cursor-not-allowed disabled:opacity-60`;
// En móvil (< sm) todos los botones miden al menos 44 px de alto (zona táctil cómoda); desde `sm`, con el
// ratón, conservan su tamaño compacto.
export const buttonSizeClasses = {
  md: 'px-4 py-2.5 max-sm:min-h-11',
  sm: 'px-3 py-1.5 text-sm max-sm:min-h-11',
  lg: 'px-6 py-3 text-base max-sm:min-h-11',
} as const;
// Primario: blanco sobre brand-800 (9,3:1); al pasar el ratón, brand-700 (6,5:1).
export const buttonPrimaryTone = 'bg-brand-800 text-white hover:bg-brand-700';
export const buttonSecondaryTone =
  'border border-slate-300 bg-white text-slate-900 hover:bg-slate-50';

export const buttonClass = `${buttonBaseClass} ${buttonSizeClasses.md} ${buttonPrimaryTone}`;

export const secondaryButtonClass = `${buttonBaseClass} ${buttonSizeClasses.md} ${buttonSecondaryTone}`;

export const linkClass = `rounded-sm font-medium text-slate-900 underline underline-offset-2 hover:text-slate-600 ${focusRingClass}`;

// Enlace «← Volver» de las pantallas internas. Zona táctil de 44 px de alto sin ocupar más espacio: el
// margen negativo compensa el alto añadido, así que el título que sigue queda donde estaba.
export const backLinkClass = `-my-3 inline-flex min-h-11 items-center gap-1 rounded-sm text-sm font-medium text-ink-muted hover:text-ink ${focusRingClass}`;

// Acción de texto de una fila de acciones (Ver, Editar, Eliminar): zona táctil de 44 px de alto y 44 de ancho
// como mínimo, con fondo al pasar el ratón. Se combina con el color del texto de cada acción.
export const rowActionClass = `inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-3 text-sm font-medium underline sm:min-h-9 underline-offset-4 ${focusRingClass}`;

export const Card = ({ children }: { children: ReactNode }) => (
  <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm sm:p-8">{children}</div>
);

// Etiqueta de las funciones que todavía no existen.
export const PendingBadge = () => (
  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
    Pronto
  </span>
);

type AlertTone = 'error' | 'info' | 'success';

const alertTones: Record<AlertTone, string> = {
  error: 'border-red-200 bg-red-50 text-red-900',
  info: 'border-slate-200 bg-slate-50 text-slate-800',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
};

// Los errores se anuncian al instante (role="alert"); el resto, de forma educada (role="status").
export const Alert = ({ tone, children }: { tone: AlertTone; children: ReactNode }) => (
  <div
    role={tone === 'error' ? 'alert' : 'status'}
    className={`rounded-lg border px-4 py-3 text-sm ${alertTones[tone]}`}
  >
    {children}
  </div>
);

type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & {
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  // Elemento dentro del campo, a la derecha (p. ej. el botón de mostrar la contraseña).
  trailing?: ReactNode;
};

export const TextField = ({
  id,
  label,
  error,
  hint,
  trailing,
  className,
  ...input
}: TextFieldProps) => {
  const describedBy = [error ? `${id}-error` : null, hint ? `${id}-hint` : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div>
      <label className="block text-sm font-medium text-slate-700" htmlFor={id}>
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={`mt-1 block min-h-11 w-full rounded-lg border bg-white px-3 py-2 text-base ${controlFocusClass} ${
            error ? 'border-red-500' : 'border-slate-300'
          } ${trailing ? 'pr-12' : ''} ${className ?? ''}`}
          {...input}
        />
        {trailing && (
          // El campo lleva `mt-1`: el elemento de la derecha se alinea con la caja del campo, no con el hueco.
          <div className="absolute top-1 right-0 bottom-0 flex items-center">{trailing}</div>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-sm text-slate-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
};

const controlClass = (error: string | undefined): string =>
  `mt-1 block min-h-11 w-full rounded-lg border bg-white px-3 py-2 text-base ${controlFocusClass} ${
    error ? 'border-red-500' : 'border-slate-300'
  }`;

const describedByOf = (id: string, error?: string, hint?: string): string | undefined =>
  [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || undefined;

const FieldMessages = ({ id, error, hint }: { id: string; error?: string; hint?: string }) => (
  <>
    {hint && (
      <p id={`${id}-hint`} className="mt-1 text-sm text-slate-500">
        {hint}
      </p>
    )}
    {error && (
      <p id={`${id}-error`} className="mt-1 text-sm text-red-700">
        {error}
      </p>
    )}
  </>
);

type SelectFieldProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id'> & {
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
};

export const SelectField = ({ id, label, error, hint, children, ...select }: SelectFieldProps) => (
  <div>
    <label className="block text-sm font-medium text-slate-700" htmlFor={id}>
      {label}
    </label>
    <select
      id={id}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedByOf(id, error, hint)}
      className={controlClass(error)}
      {...select}
    >
      {children}
    </select>
    <FieldMessages id={id} {...(error ? { error } : {})} {...(hint ? { hint } : {})} />
  </div>
);

type TextAreaFieldProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'> & {
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
};

export const TextAreaField = ({ id, label, error, hint, ...area }: TextAreaFieldProps) => (
  <div>
    <label className="block text-sm font-medium text-slate-700" htmlFor={id}>
      {label}
    </label>
    <textarea
      id={id}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedByOf(id, error, hint)}
      className={controlClass(error)}
      {...area}
    />
    <FieldMessages id={id} {...(error ? { error } : {})} {...(hint ? { hint } : {})} />
  </div>
);
