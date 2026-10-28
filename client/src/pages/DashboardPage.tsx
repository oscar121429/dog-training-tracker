import { useAuth } from '../auth/AuthContext';
import { Card } from '../components/ui';

// Zona privada inicial. Solo se monta dentro de RequireAuth, así que la sesión ya está confirmada.
// Las mascotas y los ejercicios llegan en fases posteriores del roadmap.
export const DashboardPage = () => {
  const { state } = useAuth();
  if (state.status !== 'authenticated') return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold sm:text-3xl">¡Bienvenido a Evolución Canina!</h1>
        <p className="mt-1 text-slate-600">Sesión iniciada como {state.session.user.email}</p>
      </div>

      <Card>
        <h2 className="text-lg font-semibold">Progreso de tu perro</h2>
        <p className="mt-2 text-slate-700">
          Aquí verás la evolución de tu perro: puntuaciones diarias por ejercicio y su progreso
          semanal.
        </p>
        <p className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
          Todavía no hay datos que mostrar. Muy pronto podrás añadir a tu perro y registrar sus
          entrenamientos.
        </p>
      </Card>
    </div>
  );
};
