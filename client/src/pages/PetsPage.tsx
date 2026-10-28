import { Link } from 'react-router-dom';
import type { Pet } from '@dog-training/shared';
import { useRemote } from '../auth/useRemote';
import { Icon } from '../components/icons';
import { Alert, buttonClass, secondaryButtonClass } from '../components/ui';
import { formatSex, formatWeight } from '../lib/petFormat';
import { listPets } from '../services/pets';

const PetCard = ({ pet }: { pet: Pet }) => {
  const details = [pet.breed, formatSex(pet.sex), formatWeight(pet.weightKg)].filter(Boolean);
  return (
    <li>
      <Link
        to={`/app/mascotas/${pet.id}`}
        className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-emerald-300 hover:shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
      >
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
          <Icon name="paw" className="size-6" />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-semibold">{pet.name}</span>
          <span className="block truncate text-sm text-slate-600">
            {details.length > 0 ? details.join(' · ') : 'Sin más datos'}
          </span>
        </span>
      </Link>
    </li>
  );
};

export const PetsPage = () => {
  const { state, reload } = useRemote(listPets, 'list');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Mis mascotas</h1>
        {state.status === 'ready' && state.data.length > 0 && (
          <Link to="/app/mascotas/nueva" className={`${buttonClass} gap-2`}>
            <Icon name="plus" className="size-4" />
            Añadir mascota
          </Link>
        )}
      </div>

      {state.status === 'loading' && (
        <p className="py-10 text-center text-slate-600" role="status">
          Cargando tus mascotas…
        </p>
      )}

      {(state.status === 'error' || state.status === 'not_found') && (
        <div className="space-y-4">
          <Alert tone="error">No hemos podido cargar tus mascotas. Inténtalo de nuevo.</Alert>
          <button type="button" onClick={reload} className={secondaryButtonClass}>
            Reintentar
          </button>
        </div>
      )}

      {state.status === 'ready' && state.data.length === 0 && (
        <section
          aria-labelledby="no-pets"
          className="flex flex-col items-center rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-14 text-center"
        >
          <span className="grid size-16 place-items-center rounded-full bg-emerald-50 text-emerald-700">
            <Icon name="paw" className="size-8" />
          </span>
          <h2 id="no-pets" className="mt-4 text-lg font-semibold">
            Todavía no has añadido ninguna mascota
          </h2>
          <p className="mt-1 max-w-sm text-sm text-slate-600">
            Añade a tu perro para guardar sus datos. Más adelante podrás registrar sus
            entrenamientos.
          </p>
          <Link to="/app/mascotas/nueva" className={`${buttonClass} mt-6 gap-2`}>
            <Icon name="plus" className="size-4" />
            Añadir mi primera mascota
          </Link>
        </section>
      )}

      {state.status === 'ready' && state.data.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2" aria-label="Lista de mascotas">
          {state.data.map((pet) => (
            <PetCard key={pet.id} pet={pet} />
          ))}
        </ul>
      )}
    </div>
  );
};
