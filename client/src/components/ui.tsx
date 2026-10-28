import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

// Piezas visuales compartidas por las páginas. Mismo estilo que la página /verify-email:
// Tailwind con la paleta slate y botón principal oscuro.

export const buttonClass =
  'inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 font-semibold text-white transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:opacity-60';

export const secondaryButtonClass =
  'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 font-semibold text-slate-900 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:opacity-60';

export const linkClass =
  'font-medium text-slate-900 underline underline-offset-2 hover:text-slate-600';

export const Card = ({ children }: { children: ReactNode }) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
    {children}
  </div>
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
};

export const TextField = ({ id, label, error, hint, className, ...input }: TextFieldProps) => {
  const describedBy = [error ? `${id}-error` : null, hint ? `${id}-hint` : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div>
      <label className="block text-sm font-medium text-slate-700" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={`mt-1 block w-full rounded-lg border px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-900 ${
          error ? 'border-red-500' : 'border-slate-300'
        } ${className ?? ''}`}
        {...input}
      />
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
  `mt-1 block w-full rounded-lg border bg-white px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-900 ${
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
