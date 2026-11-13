import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { Pet } from '@dog-training/shared';
import { useRemote } from '../auth/useRemote';
import { Button, ButtonLink } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Icon } from '../components/icons';
import { LoadingState, Skeleton } from '../components/Loading';
import { PetAvatar } from '../components/PetAvatar';
import { PetDeleteControl } from '../components/PetDeleteControl';
import { PetPhotoField } from '../components/PetPhotoField';
import { TrainingHistory } from '../components/TrainingHistory';
import { Alert, backLinkClass, focusRingClass } from '../components/ui';
import { formatBirthDate, formatSex, formatWeight } from '../lib/petFormat';
import { usePetPhoto } from '../pets/usePetPhoto';
import { getPet } from '../services/pets';

// Ficha de una mascota (/app/mascotas/:petId): cabecera con avatar (provisional: huella), nombre y datos
// principales, accesos a Entrenar, al plan, a Historial y a Estadísticas, y las acciones de editar y
// eliminar. Solo muestra los campos que existen: raza, sexo, fecha de nacimiento, peso y observaciones.
// Al entrar aquí esta mascota pasa a ser la activa (pets/ActivePet.tsx), así que «Estadísticas» la abre.

const NOT_SET = 'No indicado';

const Detail = ({ label, value }: { label: string; value: string | null }) => (
  <div>
    <dt className="text-sm font-medium text-ink-muted">{label}</dt>
    <dd className={value === null ? 'mt-1 text-ink-muted' : 'mt-1 font-medium text-ink'}>
      {value ?? NOT_SET}
    </dd>
  </div>
);

const quickLinkClass = `inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-brand-800 hover:bg-brand-50 ${focusRingClass}`;

const PetDetailContent = ({ pet }: { pet: Pet }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { photoUrl, save, remove } = usePetPhoto(pet.id, pet.photoUrl);
  // Tras crear la mascota con una fotografía que no se pudo subir (ver PetFormPage).
  const photoFailed = (location.state as { photoFailed?: boolean } | null)?.photoFailed === true;

  return (
    <>
      {photoFailed && (
        <Alert tone="info">
          La mascota se ha guardado, pero no hemos podido subir la fotografía. Puedes añadirla de
          nuevo desde aquí abajo.
        </Alert>
      )}
      <section
        aria-label={`Ficha de ${pet.name}`}
        className="rounded-2xl border border-line bg-surface p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-4 sm:gap-5">
            <PetAvatar name={pet.name} photoUrl={photoUrl} size="xl" className="max-sm:size-16" />
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight break-words text-ink sm:text-3xl">
                {pet.name}
              </h1>
              <p className="mt-0.5 text-ink-muted">
                {[pet.breed, formatSex(pet.sex), formatWeight(pet.weightKg)]
                  .filter(Boolean)
                  .join(' · ') || 'Sin más datos'}
              </p>
            </div>
          </div>
          {/* Móvil: «Entrenar» (principal) a todo el ancho y «Editar plan» y «Editar» en dos columnas iguales.
              Desde `sm`, en una fila. */}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <ButtonLink
              to={`/app/entrenar/${encodeURIComponent(pet.id)}`}
              leading={<Icon name="activity" className="size-5" />}
              className="col-span-2"
            >
              Entrenar
            </ButtonLink>
            <ButtonLink variant="secondary" to={`/app/mascotas/${pet.id}/plan`}>
              Editar plan
            </ButtonLink>
            <ButtonLink variant="secondary" to={`/app/mascotas/${pet.id}/editar`}>
              Editar
            </ButtonLink>
          </div>
        </div>
        <div className="mt-5 border-t border-line pt-3 max-sm:-mb-1">
          <div className="-ml-3 flex flex-wrap gap-1">
            <Link to="/app/historial" className={quickLinkClass}>
              <Icon name="clock" className="size-4" />
              Historial
            </Link>
            <Link to="/app/estadisticas" className={quickLinkClass}>
              <Icon name="chart" className="size-4" />
              Estadísticas
            </Link>
          </div>
        </div>
      </section>

      <section
        aria-labelledby="pet-photo-title"
        className="rounded-2xl border border-line bg-surface p-5 shadow-sm sm:p-6"
      >
        <h2 id="pet-photo-title" className="mb-4 text-lg font-semibold text-ink">
          Fotografía de {pet.name}
        </h2>
        <PetPhotoField
          name={pet.name}
          photoUrl={photoUrl}
          onSave={save}
          onRemove={remove}
          note="Se guarda al confirmar el encuadre."
        />
      </section>

      <section
        aria-labelledby="pet-data-title"
        className="rounded-2xl border border-line bg-surface p-5 shadow-sm sm:p-6"
      >
        <h2 id="pet-data-title" className="text-lg font-semibold text-ink">
          Datos de {pet.name}
        </h2>
        <dl className="mt-4 grid gap-5 sm:grid-cols-2">
          <Detail label="Raza" value={pet.breed} />
          <Detail label="Sexo" value={formatSex(pet.sex)} />
          <Detail label="Fecha de nacimiento" value={formatBirthDate(pet.birthDate)} />
          <Detail label="Peso" value={formatWeight(pet.weightKg)} />
          <div className="sm:col-span-2">
            <dt className="text-sm font-medium text-ink-muted">Observaciones</dt>
            <dd
              className={`mt-1 whitespace-pre-wrap break-words ${
                pet.notes === null ? 'text-ink-muted' : 'font-medium text-ink'
              }`}
            >
              {pet.notes ?? NOT_SET}
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="pet-history-title" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="pet-history-title" className="text-lg font-semibold text-ink">
            Historial de entrenamientos
          </h2>
          <ButtonLink to={`/app/historial/nueva?mascota=${encodeURIComponent(pet.id)}`}>
            Registrar sesión
          </ButtonLink>
        </div>
        <TrainingHistory
          petId={pet.id}
          returnTo={`/app/mascotas/${pet.id}`}
          emptyText={`Todavía no has registrado ninguna sesión de ${pet.name}.`}
        />
      </section>

      <section
        aria-labelledby="pet-danger-title"
        className="rounded-2xl border border-red-200 bg-surface p-5 sm:p-6"
      >
        <h2 id="pet-danger-title" className="text-lg font-semibold text-ink">
          Eliminar mascota
        </h2>
        <p className="mt-1 mb-4 text-sm text-ink-muted">
          Se borran sus datos y todo su historial de entrenamientos. No se puede deshacer.
        </p>
        <PetDeleteControl
          pet={pet}
          onDeleted={() => navigate('/app/mascotas', { replace: true })}
        />
      </section>
    </>
  );
};

export const PetDetailPage = () => {
  const { petId = '' } = useParams();
  const { state, reload } = useRemote(() => getPet(petId), petId);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link to="/app/mascotas" className={backLinkClass}>
        <span aria-hidden="true">←</span> Mis mascotas
      </Link>

      {state.status === 'loading' && (
        <div className="space-y-4">
          <LoadingState label="Cargando la mascota…" />
          <Skeleton className="h-48 w-full rounded-2xl" />
        </div>
      )}

      {state.status === 'not_found' && (
        <EmptyState
          icon="paw"
          headingAs="h1"
          titleId="pet-not-found"
          title="Mascota no encontrada"
          description="Esta mascota no existe o ya se ha eliminado."
          action={<ButtonLink to="/app/mascotas">Ver mis mascotas</ButtonLink>}
        />
      )}

      {state.status === 'error' && (
        <div className="space-y-4">
          <Alert tone="error">No hemos podido cargar la mascota. Inténtalo de nuevo.</Alert>
          <Button variant="secondary" onClick={reload}>
            Reintentar
          </Button>
        </div>
      )}

      {state.status === 'ready' && <PetDetailContent pet={state.data} />}
    </div>
  );
};
