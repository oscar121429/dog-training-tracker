import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AuthCard } from '../components/AuthCard';
import { Button, ButtonLink } from '../components/Button';
import { ResendVerificationForm } from '../components/ResendVerificationForm';
import { Alert, linkClass } from '../components/ui';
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

  if (status === 'ready' || status === 'loading') {
    return (
      <AuthCard icon="mail" tone="info" title="Confirma tu correo electrónico">
        <p className="text-ink">
          Pulsa el botón para confirmar que esta dirección de correo te pertenece y activar tu
          cuenta.
        </p>
        <Button
          size="lg"
          onClick={() => void confirm()}
          loading={status === 'loading'}
          loadingLabel="Confirmando…"
          className="mt-6 w-full"
        >
          Confirmar mi correo electrónico
        </Button>
      </AuthCard>
    );
  }

  if (status === 'verified') {
    return (
      <AuthCard icon="check" tone="success" title="¡Correo verificado!">
        <Alert tone="success">Tu cuenta está activa. Ya puedes iniciar sesión.</Alert>
        <ButtonLink to="/login" size="lg" className="mt-6 w-full">
          Iniciar sesión
        </ButtonLink>
      </AuthCard>
    );
  }

  if (status === 'invalid') {
    return (
      <AuthCard
        icon="alert"
        tone="danger"
        title="Enlace no válido"
        footer={
          <Link to="/login" className={linkClass}>
            Iniciar sesión
          </Link>
        }
      >
        <Alert tone="error">
          El enlace de verificación no es válido, ha caducado o ya se ha utilizado. Si ya
          verificaste tu correo, puedes iniciar sesión; si no, pide un nuevo enlace.
        </Alert>
        <ResendVerificationForm />
      </AuthCard>
    );
  }

  if (status === 'rate_limited') {
    return (
      <AuthCard icon="alert" tone="danger" title="Demasiados intentos">
        <Alert tone="error">Inténtalo de nuevo más tarde.</Alert>
      </AuthCard>
    );
  }

  return (
    <AuthCard icon="alert" tone="danger" title="No hemos podido verificar tu correo">
      <Alert tone="error">
        Ha ocurrido un problema. Tu enlace sigue siendo válido: vuelve a intentarlo.
      </Alert>
      <Button size="lg" onClick={() => void confirm()} className="mt-6 w-full">
        Reintentar
      </Button>
    </AuthCard>
  );
};
