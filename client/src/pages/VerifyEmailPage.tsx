import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  resendVerification,
  verifyEmail,
  type ResendOutcome,
  type VerifyEmailOutcome,
} from '../services/auth';

// Página intermedia del enlace del correo. El token llega en el FRAGMENTO de la URL
// (/verify-email#token=...): el navegador no lo envía al servidor ni lo incluye en Referer. Abrir esta
// página NO consume el token; solo lo hace la acción explícita del botón (POST).

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const readTokenFromHash = (): string | null => {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  return token !== null && TOKEN_PATTERN.test(token) ? token : null;
};

type Status = 'ready' | 'loading' | VerifyEmailOutcome;

const Message = ({ children }: { children: string }) => (
  <p className="mt-4 text-slate-700" role="status">
    {children}
  </p>
);

const ResendForm = () => {
  const [email, setEmail] = useState('');
  const [outcome, setOutcome] = useState<ResendOutcome | 'idle' | 'sending'>('idle');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setOutcome('sending');
    setOutcome(await resendVerification(email.trim()));
  };

  return (
    <form className="mt-6" onSubmit={(event) => void submit(event)}>
      <label className="block text-sm font-medium text-slate-700" htmlFor="resend-email">
        Correo electrónico
      </label>
      <input
        id="resend-email"
        type="email"
        autoComplete="email"
        required
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className="mt-1 block w-full rounded border border-slate-300 px-3 py-2"
      />
      <button
        type="submit"
        disabled={outcome === 'sending'}
        className="mt-3 rounded bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-60"
      >
        Enviar un nuevo enlace
      </button>
      {outcome === 'accepted' && (
        <Message>
          Si existe una cuenta pendiente de verificar con ese correo, recibirás un nuevo enlace en
          unos minutos.
        </Message>
      )}
      {outcome === 'invalid_email' && <Message>Introduce un correo electrónico válido.</Message>}
      {outcome === 'rate_limited' && (
        <Message>Has hecho demasiadas solicitudes. Inténtalo de nuevo más tarde.</Message>
      )}
      {outcome === 'error' && (
        <Message>No hemos podido procesar la solicitud. Inténtalo de nuevo.</Message>
      )}
    </form>
  );
};

export const VerifyEmailPage = () => {
  // Se lee una sola vez al abrir la página.
  const [token] = useState<string | null>(readTokenFromHash);
  const [status, setStatus] = useState<Status>(token === null ? 'invalid' : 'ready');

  // Quita el token de la barra de direcciones y del historial en cuanto se ha leído.
  useEffect(() => {
    if (window.location.hash !== '') {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  const confirm = async () => {
    if (token === null) return;
    setStatus('loading');
    setStatus(await verifyEmail(token));
  };

  return (
    <main className="mx-auto max-w-xl p-6">
      <h1 className="text-2xl font-bold">Evolución Canina</h1>

      {(status === 'ready' || status === 'loading') && (
        <>
          <h2 className="mt-6 text-xl font-semibold">Confirma tu correo electrónico</h2>
          <p className="mt-2 text-slate-700">
            Pulsa el botón para confirmar que esta dirección de correo te pertenece y activar tu
            cuenta.
          </p>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={status === 'loading'}
            className="mt-4 rounded bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-60"
          >
            {status === 'loading' ? 'Confirmando…' : 'Confirmar mi correo electrónico'}
          </button>
        </>
      )}

      {status === 'verified' && (
        <>
          <h2 className="mt-6 text-xl font-semibold">¡Correo verificado!</h2>
          <Message>Tu cuenta está activa. Ya puedes iniciar sesión.</Message>
          <Link
            to="/login"
            className="mt-4 inline-block rounded bg-slate-900 px-4 py-2 font-semibold text-white"
          >
            Iniciar sesión
          </Link>
        </>
      )}

      {status === 'invalid' && (
        <>
          <h2 className="mt-6 text-xl font-semibold">Enlace no válido</h2>
          <Message>
            El enlace de verificación no es válido, ha caducado o ya se ha utilizado. Si ya
            verificaste tu correo, puedes iniciar sesión; si no, pide un nuevo enlace.
          </Message>
          <ResendForm />
          <Link to="/login" className="mt-6 inline-block text-slate-700 underline">
            Iniciar sesión
          </Link>
        </>
      )}

      {status === 'rate_limited' && (
        <>
          <h2 className="mt-6 text-xl font-semibold">Demasiados intentos</h2>
          <Message>Inténtalo de nuevo más tarde.</Message>
        </>
      )}

      {status === 'error' && (
        <>
          <h2 className="mt-6 text-xl font-semibold">No hemos podido verificar tu correo</h2>
          <Message>
            Ha ocurrido un problema. Tu enlace sigue siendo válido: vuelve a intentarlo.
          </Message>
          <button
            type="button"
            onClick={() => void confirm()}
            className="mt-4 rounded bg-slate-900 px-4 py-2 font-semibold text-white"
          >
            Reintentar
          </button>
        </>
      )}
    </main>
  );
};
