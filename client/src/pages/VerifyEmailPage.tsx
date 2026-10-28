import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ResendVerificationForm } from '../components/ResendVerificationForm';
import { Alert, Card, buttonClass, linkClass } from '../components/ui';
import { verifyEmail, type VerifyEmailOutcome } from '../services/auth';

// Página intermedia del enlace del correo. El token llega en el FRAGMENTO de la URL
// (/verify-email#token=...): el navegador no lo envía al servidor ni lo incluye en Referer. Abrir esta
// página NO consume el token; solo lo hace la acción explícita del botón (POST).

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const readTokenFromHash = (): string | null => {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  return token !== null && TOKEN_PATTERN.test(token) ? token : null;
};

type Status = 'ready' | 'loading' | VerifyEmailOutcome;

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
    <div className="mx-auto max-w-md">
      <Card>
        {(status === 'ready' || status === 'loading') && (
          <>
            <h1 className="text-2xl font-bold">Confirma tu correo electrónico</h1>
            <p className="mt-3 text-slate-700">
              Pulsa el botón para confirmar que esta dirección de correo te pertenece y activar tu
              cuenta.
            </p>
            <button
              type="button"
              onClick={() => void confirm()}
              disabled={status === 'loading'}
              className={`${buttonClass} mt-5`}
            >
              {status === 'loading' ? 'Confirmando…' : 'Confirmar mi correo electrónico'}
            </button>
          </>
        )}

        {status === 'verified' && (
          <>
            <h1 className="text-2xl font-bold">¡Correo verificado!</h1>
            <div className="mt-4">
              <Alert tone="success">Tu cuenta está activa. Ya puedes iniciar sesión.</Alert>
            </div>
            <Link to="/login" className={`${buttonClass} mt-5`}>
              Iniciar sesión
            </Link>
          </>
        )}

        {status === 'invalid' && (
          <>
            <h1 className="text-2xl font-bold">Enlace no válido</h1>
            <div className="mt-4">
              <Alert tone="error">
                El enlace de verificación no es válido, ha caducado o ya se ha utilizado. Si ya
                verificaste tu correo, puedes iniciar sesión; si no, pide un nuevo enlace.
              </Alert>
            </div>
            <ResendVerificationForm />
            <Link to="/login" className={`${linkClass} mt-6 inline-block`}>
              Iniciar sesión
            </Link>
          </>
        )}

        {status === 'rate_limited' && (
          <>
            <h1 className="text-2xl font-bold">Demasiados intentos</h1>
            <div className="mt-4">
              <Alert tone="error">Inténtalo de nuevo más tarde.</Alert>
            </div>
          </>
        )}

        {status === 'error' && (
          <>
            <h1 className="text-2xl font-bold">No hemos podido verificar tu correo</h1>
            <div className="mt-4">
              <Alert tone="error">
                Ha ocurrido un problema. Tu enlace sigue siendo válido: vuelve a intentarlo.
              </Alert>
            </div>
            <button type="button" onClick={() => void confirm()} className={`${buttonClass} mt-5`}>
              Reintentar
            </button>
          </>
        )}
      </Card>
    </div>
  );
};
