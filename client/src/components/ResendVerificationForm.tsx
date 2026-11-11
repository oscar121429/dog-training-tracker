import { useState, type FormEvent } from 'react';
import { resendVerification, type ResendOutcome } from '../services/auth';
import { Button } from './Button';
import { Alert, TextField } from './ui';

// Formulario de reenvío del correo de verificación. La respuesta es la misma exista o no la cuenta:
// no se insinúa si el correo está registrado.
export const ResendVerificationForm = ({ initialEmail = '' }: { initialEmail?: string }) => {
  const [email, setEmail] = useState(initialEmail);
  const [outcome, setOutcome] = useState<ResendOutcome | 'idle' | 'sending'>('idle');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setOutcome('sending');
    setOutcome(await resendVerification(email.trim()));
  };

  return (
    <form className="mt-6 space-y-3" onSubmit={(event) => void submit(event)}>
      <TextField
        id="resend-email"
        label="Correo electrónico"
        type="email"
        autoComplete="email"
        required
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <Button
        type="submit"
        variant="secondary"
        loading={outcome === 'sending'}
        loadingLabel="Enviando…"
        className="w-full"
      >
        Enviar un nuevo enlace
      </Button>
      {outcome === 'accepted' && (
        <Alert tone="success">
          Si existe una cuenta pendiente de verificar con ese correo, recibirás un nuevo enlace en
          unos minutos.
        </Alert>
      )}
      {outcome === 'invalid_email' && (
        <Alert tone="error">Introduce un correo electrónico válido.</Alert>
      )}
      {outcome === 'rate_limited' && (
        <Alert tone="error">Has hecho demasiadas solicitudes. Inténtalo de nuevo más tarde.</Alert>
      )}
      {outcome === 'error' && (
        <Alert tone="error">No hemos podido procesar la solicitud. Inténtalo de nuevo.</Alert>
      )}
    </form>
  );
};
