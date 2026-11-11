import { useState, type FormEvent, type ReactNode } from 'react';
import {
  PET_BREED_MAX_LENGTH,
  PET_MIN_BIRTH_DATE,
  PET_NAME_MAX_LENGTH,
  PET_NOTES_MAX_LENGTH,
  PET_WEIGHT_MAX_KG,
  petInputSchema,
  type Pet,
  type PetInput,
} from '@dog-training/shared';
import type { FieldErrors } from '../services/pets';
import { Button, ButtonLink } from './Button';
import { Alert, SelectField, TextAreaField, TextField } from './ui';

export type PetFormResult =
  { ok: true } | { ok: false; fieldErrors?: FieldErrors; message?: string };

type PetField = 'name' | 'breed' | 'birthDate' | 'weightKg' | 'sex' | 'notes';

// Peso escrito por la persona: admite coma o punto decimal. Vacío = sin peso; algo que no es un número
// se marca como no válido (NaN) para que el esquema compartido lo rechace.
const parseWeight = (text: string): number | null => {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  return /^\d+([.,]\d+)?$/.test(trimmed) ? Number(trimmed.replace(',', '.')) : Number.NaN;
};

const todayIso = (): string => new Date().toISOString().slice(0, 10);

interface PetFormProps {
  initial?: Pet;
  submitLabel: string;
  cancelTo: string;
  onSubmit: (input: PetInput) => Promise<PetFormResult>;
  // Fotografía de la mascota (recibe el nombre escrito, para la inicial y los textos). Opcional.
  renderPhoto?: (name: string) => ReactNode;
}

export const PetForm = ({
  initial,
  submitLabel,
  cancelTo,
  onSubmit,
  renderPhoto,
}: PetFormProps) => {
  const [name, setName] = useState(initial?.name ?? '');
  const [breed, setBreed] = useState(initial?.breed ?? '');
  const [birthDate, setBirthDate] = useState(initial?.birthDate ?? '');
  const [weight, setWeight] = useState(
    initial?.weightKg == null ? '' : String(initial.weightKg).replace('.', ','),
  );
  const [sex, setSex] = useState<string>(initial?.sex ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const input = {
      name,
      breed,
      birthDate,
      weightKg: parseWeight(weight),
      sex: sex === '' ? null : sex,
      notes,
    };
    // Misma validación que el servidor (esquema compartido).
    const parsed = petInputSchema.safeParse(input);
    if (!parsed.success) {
      const found: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? '');
        if (found[field] === undefined) found[field] = issue.message;
      }
      if (found.weightKg !== undefined && Number.isNaN(input.weightKg)) {
        found.weightKg = 'Introduce un peso válido, por ejemplo 12,5';
      }
      setErrors(found);
      return;
    }
    setErrors({});

    setSubmitting(true);
    const result = await onSubmit(input as PetInput);
    setSubmitting(false);
    if (!result.ok) {
      setErrors(result.fieldErrors ?? {});
      const hasFieldErrors = Object.keys(result.fieldErrors ?? {}).length > 0;
      setFormError(
        result.message ??
          (hasFieldErrors ? 'Revisa los campos marcados.' : 'No hemos podido guardar los cambios.'),
      );
    }
  };

  const error = (field: PetField) => errors[field];

  return (
    <form className="space-y-5" noValidate onSubmit={(event) => void submit(event)}>
      {renderPhoto?.(name)}
      <p className="text-sm text-ink-muted">
        Los campos marcados con * son obligatorios. El resto es opcional.
      </p>
      <TextField
        id="pet-name"
        label="Nombre *"
        required
        autoComplete="off"
        maxLength={PET_NAME_MAX_LENGTH * 2}
        value={name}
        error={error('name')}
        onChange={(event) => setName(event.target.value)}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          id="pet-breed"
          label="Raza"
          autoComplete="off"
          maxLength={PET_BREED_MAX_LENGTH * 2}
          value={breed}
          error={error('breed')}
          onChange={(event) => setBreed(event.target.value)}
        />
        <SelectField
          id="pet-sex"
          label="Sexo"
          value={sex}
          error={error('sex')}
          onChange={(event) => setSex(event.target.value)}
        >
          <option value="">Sin especificar</option>
          <option value="macho">Macho</option>
          <option value="hembra">Hembra</option>
        </SelectField>
        <TextField
          id="pet-birth-date"
          label="Fecha de nacimiento"
          type="date"
          min={PET_MIN_BIRTH_DATE}
          max={todayIso()}
          value={birthDate}
          error={error('birthDate')}
          onChange={(event) => setBirthDate(event.target.value)}
        />
        <TextField
          id="pet-weight"
          label="Peso (kg)"
          inputMode="decimal"
          autoComplete="off"
          value={weight}
          hint={`Opcional. Hasta ${PET_WEIGHT_MAX_KG} kg, con coma o punto.`}
          error={error('weightKg')}
          onChange={(event) => setWeight(event.target.value)}
        />
      </div>
      <TextAreaField
        id="pet-notes"
        label="Observaciones"
        rows={4}
        value={notes}
        hint={`${Array.from(notes).length}/${PET_NOTES_MAX_LENGTH} caracteres`}
        error={error('notes')}
        onChange={(event) => setNotes(event.target.value)}
      />

      {formError !== null && <Alert tone="error">{formError}</Alert>}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <ButtonLink to={cancelTo} variant="secondary">
          Cancelar
        </ButtonLink>
        <Button type="submit" loading={submitting} loadingLabel="Guardando…">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
};
