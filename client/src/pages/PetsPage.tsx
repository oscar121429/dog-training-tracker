import { Link } from 'react-router-dom';
import type { Pet } from '@dog-training/shared';
import { Alert, focusRingClass } from '../components/ui';
import { Button, ButtonLink } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Icon } from '../components/icons';
import { LoadingState, Skeleton } from '../components/Loading';
import { PageHeader } from '../components/PageHeader';
import { PetAvatar } from '../components/PetAvatar';
import { PetDeleteControl } from '../components/PetDeleteControl';
import { formatSex, formatWeight } from '../lib/petFormat';
import { useActivePet } from '../pets/ActivePet';

// Listado de mascotas (/app/mascotas). Cada tarjeta lleva el avatar (provisional: huella), el nombre (enlace
// a la ficha), sus datos principales y las acciones: Entrenar, Editar y Eliminar (con confirmación). Solo
// muestra los campos que existen: nombre, raza, sexo y peso.

const PetCard = ({ pet, onDeleted }: { pet: Pet; onDeleted: () => void }) => {
  const details = [pet.breed, formatSex(pet.sex), formatWeight(pet.weightKg)].filter(Boolean);
  return (
    <li className="min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-sm transition hover:border-brand-500/50 sm:p-5">
      <Link
        to={`/app/mascotas/${pet.id}`}
        className={`flex items-center gap-4 rounded-xl ${focusRingClass}`}
      >
        <PetAvatar name={pet.name} photoUrl={pet.photoUrl} size="lg" />
        <span className="min-w-0">
          <span className="line-clamp-2 text-lg font-semibold break-words text-ink">
            {pet.name}
          </span>
          <span className="line-clamp-2 text-sm break-words text-ink-muted">
            {details.length > 0 ? details.join(' · ') : 'Sin más datos'}
          </span>
        </span>
      </Link>
      <div className="mt-4 flex flex-wrap items-start gap-2 border-t border-line pt-4">
        <ButtonLink
          to={`/app/entrenar/${encodeURIComponent(pet.id)}`}
          size="sm"
          leading={<Icon name="activity" className="size-4" />}
          aria-label={`Entrenar con ${pet.name}`}
        >
          Entrenar
        </ButtonLink>
        <ButtonLink
          to={`/app/mascotas/${pet.id}/editar`}
          variant="secondary"
          size="sm"
          aria-label={`Editar ${pet.name}`}
        >
          Editar
        </ButtonLink>
        <PetDeleteControl pet={pet} onDeleted={onDeleted} label="Eliminar" size="sm" />
      </div>
    </li>
  );
};

export const PetsPage = () => {
  // La lista es la del estado compartido (pets/ActivePet.tsx): una sola petición, que se repite al entrar
  // en /app/mascotas… y tras cada cambio (alta, baja, fotografía). No se conserva una copia propia.
  const { pets: state, reload } = useActivePet();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Mis mascotas"
        description="Tus perros y su entrenamiento."
        primaryAction={
          state.status === 'ready' && state.data.length > 0 ? (
            <ButtonLink to="/app/mascotas/nueva" leading={<Icon name="plus" className="size-4" />}>
              Añadir mascota
            </ButtonLink>
          ) : undefined
        }
      />

      {state.status === 'loading' && (
        <div className="space-y-4">
          <LoadingState label="Cargando tus mascotas…" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" aria-hidden="true">
            <Skeleton className="h-36 rounded-2xl" />
            <Skeleton className="h-36 rounded-2xl" />
          </div>
        </div>
      )}

      {state.status === 'error' && (
        <div className="space-y-4">
          <Alert tone="error">No hemos podido cargar tus mascotas. Inténtalo de nuevo.</Alert>
          <Button variant="secondary" onClick={reload}>
            Reintentar
          </Button>
        </div>
      )}

      {state.status === 'ready' && state.data.length === 0 && (
        <EmptyState
          icon="paw"
          titleId="no-pets"
          title="Todavía no has añadido ninguna mascota"
          description="Añade a tu perro para guardar sus datos. Más adelante podrás registrar sus entrenamientos."
          action={
            <ButtonLink to="/app/mascotas/nueva" leading={<Icon name="plus" className="size-4" />}>
              Añadir mi primera mascota
            </ButtonLink>
          }
        />
      )}

      {state.status === 'ready' && state.data.length > 0 && (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2" aria-label="Lista de mascotas">
          {state.data.map((pet) => (
            <PetCard key={pet.id} pet={pet} onDeleted={reload} />
          ))}
        </ul>
      )}
    </div>
  );
};
