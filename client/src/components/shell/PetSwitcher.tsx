import { useActivePet } from '../../pets/ActivePet';
import { Icon } from '../icons';
import { PetAvatar } from '../PetAvatar';
import { Skeleton } from '../Loading';

// Selector de la mascota activa de la cabecera. Es un `<select>` nativo con el avatar de la mascota al lado:
// en el móvil abre el selector del sistema y el teclado y los lectores de pantalla funcionan sin código
// propio. Cambiarlo actualiza la mascota activa de TODAS las pantallas (ver pets/ActivePet.tsx); en las
// pantallas cuya URL lleva la mascota, navega con el router, así que los avisos de cambios sin guardar
// se aplican igual que con un enlace.
//  - Sin mascotas, o si falló la carga: no se muestra nada.
//  - Con una sola mascota: solo el avatar y el nombre (no hay nada que elegir).
export const PetSwitcher = () => {
  const { pets, activePet, select } = useActivePet();

  if (pets.status === 'loading') return <Skeleton className="h-10 w-32 rounded-xl" />;
  if (pets.status !== 'ready' || activePet === null) return null;

  if (pets.data.length === 1) {
    return (
      <div className="flex min-w-0 items-center gap-2" data-testid="active-pet">
        <PetAvatar name={activePet.name} photoUrl={activePet.photoUrl} size="sm" />
        <span className="truncate font-semibold text-ink">{activePet.name}</span>
      </div>
    );
  }

  return (
    <div className="relative flex min-w-0 items-center" data-testid="active-pet">
      <PetAvatar
        name={activePet.name}
        photoUrl={activePet.photoUrl}
        size="sm"
        className="pointer-events-none absolute left-2 z-10"
      />
      <label htmlFor="active-pet-select" className="sr-only">
        Mascota activa
      </label>
      <select
        id="active-pet-select"
        value={activePet.id}
        onChange={(event) => select(event.target.value)}
        className="h-10 min-w-0 max-w-56 cursor-pointer appearance-none rounded-xl border border-line bg-surface py-0 pr-9 pl-12 text-sm font-semibold text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {pets.data.map((pet) => (
          <option key={pet.id} value={pet.id}>
            {pet.name}
          </option>
        ))}
      </select>
      <Icon
        name="chevronDown"
        className="pointer-events-none absolute right-3 size-4 text-ink-muted"
      />
    </div>
  );
};
