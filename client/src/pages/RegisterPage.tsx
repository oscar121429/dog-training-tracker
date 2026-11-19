import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { PASSWORD_MIN_LENGTH, registerRequestSchema } from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { AuthCard } from '../components/AuthCard';
import { Button } from '../components/Button';
import { PasswordField } from '../components/PasswordField';
import { ResendVerificationForm } from '../components/ResendVerificationForm';
import { Alert, TextField, linkClass } from '../components/ui';
import { register } from '../services/auth';

type FieldErrors = { email?: string; password?: string };
type Created = { email: string; emailSent: boolean };

export const RegisterPage = () => {
  const { state } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);

  if (state.status === 'authenticated') return <Navigate to="/app" replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const parsed = registerRequestSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errors: FieldErrors = {};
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
    const outcome = await register({ email, password });
    setSubmitting(false);

    switch (outcome.kind) {
      case 'created':
        // El registro no crea sesión: solo se informa de que hay que verificar el correo.
        setPassword('');
        setCreated({ email: outcome.email, emailSent: outcome.emailSent });
        break;
      case 'password_too_common':
        setFieldErrors({ password: 'Esa contraseña es demasiado común. Elige otra.' });
        break;
      case 'unavailable':
        // Mismo mensaje que cualquier otro rechazo: no se confirma si el correo ya existe.
        setFormError(
          'No hemos podido crear la cuenta con esos datos. Si ya tienes una cuenta, inicia sesión.',
        );
        break;
      case 'validation':
        setFormError('Revisa el correo y la contraseña e inténtalo de nuevo.');
        break;
      case 'registration_closed':
        setFormError('La creación de cuentas no está disponible temporalmente.');
        break;
      case 'rate_limited':
        setFormError('Has hecho demasiados intentos. Espera un rato e inténtalo de nuevo.');
        break;
      case 'error':
        setFormError('No hemos podido crear la cuenta. Inténtalo de nuevo en unos instantes.');
        break;
    }
  };

  if (created !== null) {
    return (
      <AuthCard
        icon="mail"
        tone="success"
        title="Verifica tu correo"
        footer={
          <Link to="/login" className={linkClass}>
            Ir a iniciar sesión
          </Link>
        }
      >
        {created.emailSent ? (
          <p className="text-ink" role="status">
            Hemos enviado un enlace de verificación a <strong>{created.email}</strong>. Ábrelo para
            activar tu cuenta; caduca en 24 horas. Después podrás iniciar sesión.
          </p>
        ) : (
          <>
            <Alert tone="info">
              Tu cuenta se ha creado, pero el correo de verificación no se ha podido enviar (es
              posible que el envío de correo aún no esté configurado). Puedes pedir el reenvío aquí
              abajo.
            </Alert>
            <ResendVerificationForm initialEmail={created.email} />
          </>
        )}
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Crear cuenta"
      description="Empieza a seguir el adiestramiento de tu perro."
      footer={
        <>
          ¿Ya tienes cuenta?{' '}
          <Link to="/login" className={linkClass}>
            Iniciar sesión
          </Link>
        </>
      }
    >
      <form className="space-y-4" noValidate onSubmit={(event) => void submit(event)}>
        <TextField
          id="register-email"
          label="Correo electrónico"
          type="email"
          autoComplete="email"
          required
          value={email}
          error={fieldErrors.email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <PasswordField
          id="register-password"
          label="Contraseña"
          autoComplete="new-password"
          required
          value={password}
          error={fieldErrors.password}
          hint={`Mínimo ${PASSWORD_MIN_LENGTH} caracteres. Sin más reglas: una frase larga es una buena contraseña.`}
          onChange={(event) => setPassword(event.target.value)}
        />

        {formError !== null && <Alert tone="error">{formError}</Alert>}

        <Button
          type="submit"
          size="lg"
          loading={submitting}
          loadingLabel="Creando cuenta…"
          className="w-full"
        >
          Crear cuenta
        </Button>
      </form>
    </AuthCard>
  );
};
