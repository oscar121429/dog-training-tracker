import { TRAINING_SCORE_DESCRIPTIONS, TRAINING_SCORES } from '@dog-training/shared';
import { useAuth } from '../auth/AuthContext';
import { Badge, ScoreBadge } from '../components/Badge';
import { ButtonLink } from '../components/Button';
import { Icon, type IconName } from '../components/icons';

// Portada pública. Solo describe lo que la aplicación hace hoy; no promete nada que no exista.

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  {
    icon: 'paw',
    title: 'Tus mascotas',
    text: 'Guarda los datos de cada perro: nombre, raza, fecha de nacimiento, peso y observaciones.',
  },
  {
    icon: 'dumbbell',
    title: 'Catálogo de ejercicios',
    text: 'Parte de ejercicios de obediencia, correa, soledad, objetos y socialización, cada uno con tres niveles, o crea los tuyos.',
  },
  {
    icon: 'activity',
    title: 'Plan y entrenamiento',
    text: 'Arma un plan de hasta 30 ejercicios por mascota y puntúalos de 0 a 4 en cada turno: casa, mañana, tarde o noche. Lo que no puntúas no cuenta como un cero.',
  },
  {
    icon: 'chart',
    title: 'Historial y progreso',
    text: 'Consulta el historial de sesiones y la evolución de las puntuaciones, con un resumen semanal.',
  },
];

const STEPS = [
  {
    title: 'Crea tu cuenta',
    text: 'Regístrate con tu correo electrónico y confírmalo con el enlace que te enviamos.',
  },
  {
    title: 'Añade a tu perro y prepara su plan',
    text: 'Da de alta a tu mascota y elige los ejercicios que quieres trabajar con ella.',
  },
  {
    title: 'Entrena y sigue su progreso',
    text: 'Puntúa cada ejercicio cuando entrenes y consulta cómo evoluciona con el tiempo.',
  },
];

const Cta = ({ authenticated }: { authenticated: boolean }) =>
  authenticated ? (
    <ButtonLink to="/app" size="lg">
      Ir a mi panel
    </ButtonLink>
  ) : (
    <>
      <ButtonLink to="/register" size="lg">
        Crear cuenta
      </ButtonLink>
      <ButtonLink to="/login" variant="secondary" size="lg">
        Iniciar sesión
      </ButtonLink>
    </>
  );

export const HomePage = () => {
  const { state } = useAuth();
  const authenticated = state.status === 'authenticated';

  return (
    <div className="space-y-16 sm:space-y-24">
      <section aria-labelledby="home-title" className="grid items-center gap-10 lg:grid-cols-2">
        <div>
          <Badge tone="brand">Seguimiento del adiestramiento canino</Badge>
          <h1
            id="home-title"
            className="mt-4 text-4xl font-bold tracking-tight text-balance text-brand-900 sm:text-5xl"
          >
            El adiestramiento de tu perro, día a día y a la vista
          </h1>
          <p className="mt-4 max-w-xl text-lg text-ink-muted">
            Evolución Canina te ayuda a organizar los ejercicios de tu perro, anotar cómo le sale
            cada uno y ver cómo mejora con el tiempo.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Cta authenticated={authenticated} />
          </div>
          {!authenticated && (
            <p className="mt-4 text-sm text-ink-muted">
              Solo necesitas un correo electrónico para empezar.
            </p>
          )}
        </div>

        {/* Ilustración: la escala de puntuación real de la aplicación (no son datos de nadie). */}
        <div className="rounded-3xl bg-brand-900 p-6 text-white shadow-sm sm:p-8">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-brand-100 text-brand-900">
              <Icon name="activity" />
            </span>
            <h2 className="text-lg font-semibold">Así puntúas cada ejercicio</h2>
          </div>
          <ul className="mt-6 space-y-3" aria-label="Escala de puntuación de 0 a 4">
            {[...TRAINING_SCORES].reverse().map((score) => (
              <li key={score} className="flex items-center gap-3">
                <ScoreBadge score={score} showMax />
                <span className="text-sm text-brand-100">{TRAINING_SCORE_DESCRIPTIONS[score]}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="home-features">
        <h2 id="home-features" className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          Qué puedes hacer
        </h2>
        <ul className="mt-8 grid gap-4 sm:grid-cols-2">
          {FEATURES.map((feature) => (
            <li
              key={feature.title}
              className="rounded-2xl border border-line bg-surface p-6 shadow-sm"
            >
              <span className="grid size-11 place-items-center rounded-xl bg-brand-50 text-brand-700">
                <Icon name={feature.icon} />
              </span>
              <h3 className="mt-4 text-lg font-semibold text-ink">{feature.title}</h3>
              <p className="mt-1 text-ink-muted">{feature.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="home-steps">
        <h2 id="home-steps" className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          Cómo empezar
        </h2>
        <ol className="mt-8 grid gap-4 md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li
              key={step.title}
              className="rounded-2xl border border-line bg-surface p-6 shadow-sm"
            >
              <span
                aria-hidden="true"
                className="grid size-9 place-items-center rounded-full bg-brand-800 font-semibold text-white"
              >
                {index + 1}
              </span>
              <h3 className="mt-4 text-lg font-semibold text-ink">{step.title}</h3>
              <p className="mt-1 text-ink-muted">{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section
        aria-labelledby="home-cta"
        className="rounded-3xl bg-brand-50 p-8 text-center ring-1 ring-brand-100 ring-inset sm:p-12"
      >
        <h2 id="home-cta" className="text-2xl font-bold tracking-tight text-brand-900 sm:text-3xl">
          {authenticated ? 'Sigue donde lo dejaste' : 'Empieza hoy con tu perro'}
        </h2>
        <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Cta authenticated={authenticated} />
        </div>
      </section>
    </div>
  );
};
