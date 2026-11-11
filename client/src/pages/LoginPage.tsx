import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { loginRequestSchema } from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { AuthCard } from '../components/AuthCard';
import { Button } from '../components/Button';
import { PasswordField } from '../components/PasswordField';
import { ResendVerificationForm } from '../components/ResendVerificationForm';
import { Alert, TextField, linkClass } from '../components/ui';
import { login, type LoginOutcome } from '../services/auth';

type Failure = Exclude<LoginOutcome, { kind: 'ok' }>['kind'];

const failureMessages: Record<Exclude<Failure, 'email_not_verified'>, string> = {
  invalid_credentials: 'Correo o contraseña incorrectos.',
  validation: 'Revisa el correo y la contraseña e inténtalo de nuevo.',
  rate_limited: 'Has hecho demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
  error: 'No hemos podido iniciar sesión. Inténtalo de nuevo en unos instantes.',
};

export const LoginPage = () => {
  const { state, signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [failure, setFailure] = useState<Failure | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Con sesión ya confirmada (o recién creada por este formulario) se entra en la zona privada.
  if (state.status === 'authenticated') return <Navigate to="/app" replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFailure(null);

    const parsed = loginRequestSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errors: { email?: string; password?: string } = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if ((field === 'email' || field === 'password') && errors[field] === undefined) {
          errors[field] = issue.message;
        }
      }
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});

    setSubmitting(true);
    const outcome = await login({ email, password });
    setSubmitting(false);
    if (outcome.kind === 'ok') {
      setPassword('');
      signIn(outcome.session);
    } else {
      setFailure(outcome.kind);
    }
  };

  return (
    <AuthCard
      title="Iniciar sesión"
      description="Accede para seguir el entrenamiento de tu perro."
      footer={
        <>
          ¿Aún no tienes cuenta?{' '}
          <Link to="/register" className={linkClass}>
            Crear cuenta
          </Link>
        </>
      }
    >
      <form className="space-y-4" noValidate onSubmit={(event) => void submit(event)}>
        <TextField
          id="login-email"
          label="Correo electrónico"
          type="email"
          autoComplete="email"
          required
          value={email}
          error={fieldErrors.email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <PasswordField
          id="login-password"
          label="Contraseña"
          autoComplete="current-password"
          required
          value={password}
          error={fieldErrors.password}
          onChange={(event) => setPassword(event.target.value)}
        />

        {failure === 'email_not_verified' && (
          <Alert tone="info">
            Tu cuenta aún no está verificada. Abre el enlace que te enviamos por correo o pide uno
            nuevo más abajo.
          </Alert>
        )}
        {failure !== null && failure !== 'email_not_verified' && (
          <Alert tone="error">{failureMessages[failure]}</Alert>
        )}

        <Button
          type="submit"
          size="lg"
          loading={submitting}
          loadingLabel="Entrando…"
          className="w-full"
        >
          Iniciar sesión
        </Button>
      </form>

      {failure === 'email_not_verified' && (
        <div className="mt-6 border-t border-line pt-2">
          <ResendVerificationForm initialEmail={email.trim()} />
        </div>
      )}
    </AuthCard>
  );
};
