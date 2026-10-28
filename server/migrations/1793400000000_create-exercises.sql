-- Up Migration
-- Fase 3: catálogo de ejercicios (predefinidos globales y personalizados de cada usuario).
--
-- * exercises: el concepto («Sentado»). user_id NULL = ejercicio PREDEFINIDO (global, de solo lectura
--   para la aplicación; lleva `slug` estable); user_id con valor = PERSONALIZADO de esa persona (sin
--   slug). La API solo modifica filas con `user_id = <usuario de la sesión>`, así que los globales y los
--   de otras cuentas son inalcanzables. ON DELETE CASCADE: al eliminar una cuenta se eliminan sus
--   ejercicios personalizados.
-- * exercise_levels: de uno a tres niveles por ejercicio (facil, intermedio, avanzado) con sus
--   instrucciones y su criterio de éxito. Son independientes: no hay ningún indicador de «dominado».
-- * Fase 4 (sesiones de entrenamiento): cada sesión se asociará a una mascota (pets.id) y a un nivel
--   (exercise_levels.id). Qué ocurre con las sesiones al eliminar un ejercicio personalizado (impedirlo
--   o archivarlo) está [PENDIENTE] y se decidirá entonces.
-- * Las restricciones repiten las reglas de @dog-training/shared (exercises.ts) como última defensa.
-- * updated_at lo mantiene la aplicación (sin trigger), igual que users.updated_at y pets.updated_at.

CREATE TABLE public.exercises (
  id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid         REFERENCES public.users (id) ON DELETE CASCADE,
  slug        text,
  category    text         NOT NULL,
  name        text         NOT NULL,
  description text,
  position    smallint     NOT NULL DEFAULT 0,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  updated_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT exercises_slug_key UNIQUE (slug),
  CONSTRAINT exercises_global_xor_custom_check CHECK ((user_id IS NULL) = (slug IS NOT NULL)),
  CONSTRAINT exercises_category_check
    CHECK (category IN ('obediencia', 'correa', 'soledad', 'objetos', 'socializacion')),
  CONSTRAINT exercises_name_length_check
    CHECK (char_length(name) BETWEEN 1 AND 80 AND name = btrim(name)),
  CONSTRAINT exercises_description_length_check
    CHECK (description IS NULL OR char_length(description) <= 1000)
);

-- Ejercicios de una persona (listado, límite por usuario y clave foránea).
CREATE INDEX exercises_user_id_idx ON public.exercises (user_id);

CREATE TABLE public.exercise_levels (
  id               uuid  PRIMARY KEY DEFAULT gen_random_uuid(),
  exercise_id      uuid  NOT NULL REFERENCES public.exercises (id) ON DELETE CASCADE,
  difficulty       text  NOT NULL,
  instructions     text  NOT NULL,
  success_criteria text  NOT NULL,
  CONSTRAINT exercise_levels_difficulty_check
    CHECK (difficulty IN ('facil', 'intermedio', 'avanzado')),
  CONSTRAINT exercise_levels_instructions_length_check
    CHECK (char_length(instructions) BETWEEN 1 AND 2000),
  CONSTRAINT exercise_levels_success_criteria_length_check
    CHECK (char_length(success_criteria) BETWEEN 1 AND 500),
  -- Un solo nivel de cada dificultad por ejercicio (también indexa exercise_id).
  CONSTRAINT exercise_levels_exercise_difficulty_key UNIQUE (exercise_id, difficulty)
);

-- Catálogo inicial (ejercicios predefinidos). Idempotente por slug.
INSERT INTO public.exercises (slug, category, position, name, description) VALUES
  ('sentado', 'obediencia', 1, 'Sentado',
   'Que tu perro se siente cuando se lo pides y mantenga la posición unos instantes. Es la base de otros ejercicios de autocontrol.'),
  ('quieto', 'obediencia', 2, 'Quieto',
   'Que permanezca en su sitio hasta que le des permiso para moverse. Se trabaja siempre con premios y avanzando poco a poco.'),
  ('llamada', 'obediencia', 3, 'Llamada',
   'Que acuda a ti cuando lo llamas. Es un ejercicio de seguridad que se construye con mucho refuerzo positivo y sin asociar la llamada a nada desagradable.'),
  ('caminar-sin-tirar', 'correa', 1, 'Caminar sin tirar',
   'Que pasee a tu lado con la correa floja. Se enseña premiando la correa floja, nunca con tirones ni correctivos.'),
  ('atencion-en-paseo', 'correa', 2, 'Mantener la atención durante el paseo',
   'Que tu perro te busque con la mirada y mantenga el contacto contigo aunque haya cosas interesantes alrededor.'),
  ('cambio-de-direccion', 'correa', 3, 'Cambiar de dirección',
   'Que te siga con la correa floja cuando giras o cambias de ritmo. Es útil para evitar estímulos antes de que tu perro se excite.'),
  ('separaciones-breves', 'soledad', 1, 'Tolerar separaciones breves',
   'Que se acostumbre a que te vayas unos instantes y vuelvas. Avanza solo mientras tu perro esté relajado; si muestra angustia (ladridos continuos, jadeo, salivación, destrozos), vuelve al paso anterior y consulta con un profesional de la conducta.'),
  ('permanecer-tranquilo', 'soledad', 2, 'Permanecer tranquilo en su zona',
   'Que descanse con calma en un lugar cómodo y asocie ese sitio con algo agradable. Es la base para después aumentar el tiempo a solas.'),
  ('tiempo-a-solas', 'soledad', 3, 'Aumentar gradualmente el tiempo a solas',
   'Que tolere ratos cada vez más largos a solas, siempre dentro de sus límites. Nunca se debe dejar a un perro solo para que se acostumbre de golpe; si hay signos de ansiedad por separación, consulta con un profesional de la conducta.'),
  ('soltar-objetos', 'objetos', 1, 'Soltar objetos',
   'Que suelte lo que tiene en la boca cuando se lo pides, a cambio de algo mejor. Nunca se le arrebata el objeto de la boca.'),
  ('inhibir-mordisqueo', 'objetos', 2, 'Inhibir el mordisqueo',
   'Que aprenda a controlar la fuerza de su boca y a no mordisquear manos ni ropa durante el juego.'),
  ('redirigir-a-juguetes', 'objetos', 3, 'Redirigir hacia juguetes apropiados',
   'Que elija sus juguetes en lugar de zapatos, muebles u otros objetos que no quieres que muerda.'),
  ('habituacion-personas', 'socializacion', 1, 'Habituación a personas',
   'Que se acostumbre poco a poco a conocer personas con calma y autocontrol, sin forzarlo nunca a acercarse.'),
  ('habituacion-perros', 'socializacion', 2, 'Habituación a otros perros',
   'Que aprenda a convivir con calma con otros perros, empezando a una distancia en la que se sienta seguro.'),
  ('habituacion-entornos', 'socializacion', 3, 'Habituación a entornos y autocontrol',
   'Que se acostumbre gradualmente a lugares, ruidos y situaciones nuevas, trabajando el autocontrol sin exposiciones bruscas.')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.exercise_levels (exercise_id, difficulty, instructions, success_criteria)
SELECT e.id, v.difficulty, v.instructions, v.success_criteria
FROM public.exercises e
JOIN (VALUES
  -- Sentado
  ('sentado', 'facil',
   'En un lugar tranquilo y sin distracciones, sostén una golosina junto a su nariz y llévala despacio hacia atrás por encima de su cabeza. Cuando su cuarto trasero toque el suelo, di Muy bien y dale la golosina. Repite 5 veces en sesiones de 2 a 3 minutos.',
   'Se sienta siguiendo la golosina en 4 de 5 intentos, sin que tengas que empujarlo.'),
  ('sentado', 'intermedio',
   'Di la palabra Sentado justo antes del gesto y retira poco a poco la golosina de la mano: usa la mano vacía y premia con la otra mano. Practica en distintas habitaciones y en distintas posiciones tuyas (de pie, agachado).',
   'Se sienta ante la palabra y el gesto con la mano vacía en 4 de 5 intentos, en al menos dos habitaciones distintas.'),
  ('sentado', 'avanzado',
   'Pide el sentado con distracciones moderadas (en el jardín, con gente pasando a distancia) y desde unos pasos de distancia. Alarga poco a poco el tiempo antes de premiar y alterna los premios de comida con caricias o juego.',
   'Se sienta a la primera orden verbal en 4 de 5 intentos con distracciones moderadas y se mantiene al menos 10 segundos.'),
  -- Quieto
  ('quieto', 'facil',
   'Pide Sentado y, con la palma abierta, di Quieto. Cuenta 2 segundos y premia mientras sigue en su sitio; después di una palabra de liberación (por ejemplo, Vale) para que sepa que puede moverse. Permanece a su lado.',
   'Permanece 3 segundos en su sitio, a tu lado, en 4 de 5 intentos.'),
  ('quieto', 'intermedio',
   'Aumenta el tiempo de forma gradual (5, 10 y 15 segundos) y da un paso atrás antes de volver a su lado para premiarlo. Vuelve siempre junto a él para premiar y liberar: todavía no lo llames.',
   'Permanece 15 segundos mientras te alejas un metro, en 4 de 5 intentos.'),
  ('quieto', 'avanzado',
   'Aumenta la distancia (de 3 a 5 metros), da una vuelta a su alrededor y practica con distracciones suaves, como un juguete en el suelo o una persona a lo lejos. Si se levanta, repite desde un nivel más fácil sin regañarlo.',
   'Permanece 30 segundos a 3 metros de ti con una distracción suave, en 3 de 5 intentos.'),
  -- Llamada
  ('llamada', 'facil',
   'En casa, sin distracciones y a 2 o 3 metros, di su nombre y Ven con tono alegre. Cuando llegue, dale una golosina muy apetecible y caricias. No lo llames nunca para algo que no le guste, como bañarlo o cortarle las uñas.',
   'Acude en menos de 3 segundos en 4 de 5 intentos dentro de casa.'),
  ('llamada', 'intermedio',
   'Practica en un espacio cerrado y seguro, o con una correa larga de 5 a 10 metros si no lo hay. Aumenta la distancia, alterna premios de comida y juego, y déjalo volver a explorar después para que llegar a ti no signifique que se acaba la diversión.',
   'Acude en 4 de 5 intentos desde 5 metros o más, con distracciones suaves, y se queda a tu lado hasta que lo liberas.'),
  ('llamada', 'avanzado',
   'Llámalo mientras explora o juega, con distracciones moderadas y siempre en un entorno seguro. Reserva para la llamada los premios mejores, los que solo recibe en este ejercicio.',
   'Interrumpe lo que está haciendo y acude en 4 de 5 intentos con distracciones moderadas, en un entorno seguro.'),
  -- Caminar sin tirar
  ('caminar-sin-tirar', 'facil',
   'En casa o en el jardín, camina unos pasos y premia con una golosina cuando tu perro esté a tu lado con la correa floja. Si tensa la correa, detente y espera a que la afloje; premia en cuanto lo haga.',
   'Camina 10 pasos seguidos con la correa floja en 4 de 5 intentos, en un lugar sin distracciones.'),
  ('caminar-sin-tirar', 'intermedio',
   'Practica en la calle, en una zona tranquila. Premia con frecuencia la correa floja y avanza solo cuando esté floja. Alterna el lado izquierdo y el derecho y espacia los premios poco a poco.',
   'Recorre 50 metros con la correa floja la mayor parte del tiempo y con premios cada vez menos frecuentes.'),
  ('caminar-sin-tirar', 'avanzado',
   'Pasea por zonas con más estímulos (otras personas, ruidos, olores). Si tira por la emoción, vuelve a premiar con más frecuencia. Usa el permiso para olfatear como recompensa por caminar bien.',
   'Camina con la correa floja durante un paseo de 10 minutos con estímulos moderados, con pocas tensiones y recuperándose rápido.'),
  -- Atención durante el paseo
  ('atencion-en-paseo', 'facil',
   'En casa, espera a que tu perro te mire a los ojos por sí solo y premia al instante. Cuando lo haga con regularidad, añade una palabra como Mírame. Sesiones cortas de 2 minutos.',
   'Te mira a los ojos durante 1 o 2 segundos al oír la palabra, en 4 de 5 intentos.'),
  ('atencion-en-paseo', 'intermedio',
   'Durante el paseo, en zonas tranquilas, pide la mirada y premia. Aumenta el tiempo de contacto visual a 3 o 5 segundos y úsalo cuando aparezca algo interesante a lo lejos.',
   'Te mira a la primera con una distracción lejana y mantiene el contacto 3 segundos, en 4 de 5 intentos.'),
  ('atencion-en-paseo', 'avanzado',
   'Pide la atención con distracciones más cercanas (otros perros o personas a una distancia en la que tu perro aún esté tranquilo). Si no puede, aumenta la distancia antes de volver a intentarlo, sin tirar de la correa.',
   'Te mira y sigue contigo cuando pasa una distracción a unos metros, en 3 de 5 intentos, sin tensar la correa.'),
  -- Cambiar de dirección
  ('cambio-de-direccion', 'facil',
   'Con tu perro a tu lado y sin distracciones, di una señal como Vamos, gira 90 grados y camina en la nueva dirección. Premia cuando te siga con la correa floja.',
   'Te sigue en el giro con la correa floja en 4 de 5 intentos, en un espacio tranquilo.'),
  ('cambio-de-direccion', 'intermedio',
   'Haz giros de 180 grados y cambios de ritmo (más rápido o más lento) durante el paseo. Avisa siempre con la señal antes de girar y premia el seguimiento.',
   'Sigue giros de 90 y 180 grados con la correa floja en 4 de 5 ocasiones durante un paseo tranquilo.'),
  ('cambio-de-direccion', 'avanzado',
   'Usa el cambio de dirección para evitar estímulos (otro perro, una moto) antes de que tu perro se excite. Gira con antelación, premia que te siga y, más adelante, vuelve a pasar a mayor distancia.',
   'Se desvía contigo ante un estímulo a distancia en 4 de 5 ocasiones y se recupera en pocos segundos.'),
  -- Tolerar separaciones breves
  ('separaciones-breves', 'facil',
   'Con tu perro tranquilo (por ejemplo, después de un paseo), cruza una puerta interior y vuelve de inmediato, sin despedidas ni saludos efusivos. Repite varias veces con 1 o 2 segundos fuera. Al volver, ofrece un premio si estuvo tranquilo.',
   'Permanece tranquilo (sin ladridos, lloros ni arañar la puerta) con 5 segundos de separación en 4 de 5 intentos.'),
  ('separaciones-breves', 'intermedio',
   'Aumenta poco a poco el tiempo (10, 30 y 60 segundos) con la puerta cerrada, variando las duraciones para que no siempre vayan en aumento. Si muestra nerviosismo, vuelve a tiempos más cortos.',
   'Permanece relajado 1 minuto fuera de tu vista, en 4 de 5 intentos.'),
  ('separaciones-breves', 'avanzado',
   'Prueba separaciones de 2 a 5 minutos, saliendo también por la puerta de la calle y sin ritual de despedida. Si es posible, observa a tu perro con una cámara para comprobar que sigue tranquilo.',
   'Permanece tranquilo 5 minutos con una salida real, comprobado con cámara, en 3 de 5 intentos.'),
  -- Permanecer tranquilo en su zona
  ('permanecer-tranquilo', 'facil',
   'Prepara una zona cómoda (cama o manta) y premia cuando se tumbe allí por su cuenta. Ofrécele un juguete para masticar para que asocie ese lugar con algo agradable. Hazlo con la puerta abierta y estando tú presente.',
   'Se tumba y descansa en su zona 2 minutos, mientras estás en la misma habitación, en 4 de 5 intentos.'),
  ('permanecer-tranquilo', 'intermedio',
   'Con tu perro en su zona, muévete por la habitación, sal brevemente de su vista y regresa. Premia la calma, no la excitación al volver. Puedes usar una palabra de señal como A tu cama.',
   'Permanece 10 minutos en su zona mientras te mueves por casa, en 4 de 5 intentos.'),
  ('permanecer-tranquilo', 'avanzado',
   'Practica con distracciones cotidianas (el timbre, visitas, movimiento en casa) y con tus ausencias breves. Premia la calma al volver, sin saludos efusivos.',
   'Permanece tranquilo en su zona durante una distracción cotidiana y al menos 20 minutos con ausencias breves.'),
  -- Aumentar el tiempo a solas
  ('tiempo-a-solas', 'facil',
   'Si tu perro ya tolera 5 minutos tranquilo, aumenta el tiempo de forma gradual (10, 15 y 20 minutos) con salidas reales, después de un paseo y con su zona preparada. Deja un juguete de masticar seguro.',
   'Permanece tranquilo 20 minutos solo, comprobado con cámara, en 4 de 5 intentos.'),
  ('tiempo-a-solas', 'intermedio',
   'Alarga a 30, 45 y 60 minutos, alternando los tiempos para que no los anticipe. No avances si ves signos de angustia: vuelve al tiempo anterior.',
   'Permanece tranquilo 1 hora solo en 4 de 5 ocasiones, sin signos de estrés (jadeo, salivación, ladridos continuos o destrozos).'),
  ('tiempo-a-solas', 'avanzado',
   'Aumenta a 2 horas y, si tu rutina lo necesita, algo más, siempre dentro de los límites de tu perro. Los cachorros no deben pasar largos periodos solos. Si no lo tolera, busca ayuda de un profesional de la conducta.',
   'Tolera el tiempo acordado de forma estable durante 2 semanas, sin signos de estrés y sin destrozos.'),
  -- Soltar objetos
  ('soltar-objetos', 'facil',
   'Ofrece un juguete y, cuando lo tenga en la boca, acerca a su nariz una golosina de más valor. Cuando lo suelte, di Suelta, premia y devuélvele el juguete. Nunca se lo arranques de la boca.',
   'Suelta el juguete al ofrecerle la golosina en 4 de 5 intentos.'),
  ('soltar-objetos', 'intermedio',
   'Di Suelta antes de enseñarle el premio y deja de mostrarlo poco a poco. Practica con objetos de valor creciente, primero juguetes y después objetos que le gusten más. Devuélvele el objeto cuando sea seguro.',
   'Suelta ante la palabra, sin ver el premio, en 4 de 5 intentos con objetos de valor medio.'),
  ('soltar-objetos', 'avanzado',
   'Practica con objetos de alto valor (un hueso, comida caída) y en distintas situaciones. Cambia el objeto por un premio mejor y devuélvelo cuando puedas. Si es un objeto peligroso, intercámbialo con calma.',
   'Suelta un objeto de alto valor ante la palabra en 4 de 5 intentos, sin gruñir ni huir.'),
  -- Inhibir el mordisqueo
  ('inhibir-mordisqueo', 'facil',
   'Cuando tu perro mordisquee tus manos o tu ropa, detén el juego en silencio unos segundos y ofrécele un juguete adecuado. Premia cuando muerda el juguete. Evita gritar o castigar.',
   'Cambia al juguete en cuanto se lo ofreces en 4 de 5 ocasiones.'),
  ('inhibir-mordisqueo', 'intermedio',
   'Juega con juguetes largos y detén el juego en cuanto sus dientes toquen la piel. Reanuda cuando se calme. Haz sesiones breves y premia el juego con la boca suave.',
   'Mantiene la boca suave durante 1 minuto de juego, en 4 de 5 sesiones.'),
  ('inhibir-mordisqueo', 'avanzado',
   'Practica en momentos de excitación (llegada de visitas, juego intenso) y con distintas personas. Detén el juego con calma y redirige a un juguete. Valora si necesita más ejercicio o más descanso.',
   'No muerde manos ni ropa durante una situación excitante y se redirige solo, en 4 de 5 ocasiones.'),
  -- Redirigir hacia juguetes
  ('redirigir-a-juguetes', 'facil',
   'Ten varios juguetes de distintos tipos a mano. Cuando empiece a morder algo no permitido, ofrécele un juguete y celebra cuando lo muerda. Retira el objeto prohibido sin dramatismo.',
   'Acepta el juguete ofrecido y deja el objeto no permitido en 4 de 5 ocasiones.'),
  ('redirigir-a-juguetes', 'intermedio',
   'Reduce la ayuda: señala el juguete o di Busca tu juguete antes de que se acerque al objeto prohibido. Rota los juguetes para mantener el interés y guarda lo que no quieres que muerda.',
   'Elige por sí solo el juguete en lugar del objeto prohibido en 4 de 5 ocasiones durante el juego libre en casa.'),
  ('redirigir-a-juguetes', 'avanzado',
   'Practica en momentos de aburrimiento o con objetos tentadores a su alcance, como cojines o zapatos. Ofrece actividades de enriquecimiento (juguetes rellenables, juegos de olfato) y refuerza que elija sus juguetes.',
   'Durante 30 minutos de libertad supervisada muerde solo sus juguetes, durante una semana.'),
  -- Habituación a personas
  ('habituacion-personas', 'facil',
   'A una distancia en la que tu perro esté relajado, deja que observe a una persona tranquila y premia la calma. Acerca la distancia poco a poco. Pide que no lo toquen ni lo miren fijamente. Nunca lo fuerces a acercarse.',
   'Observa a una persona a 3 metros sin ladrar ni esconderse, aceptando premios, en 4 de 5 ocasiones.'),
  ('habituacion-personas', 'intermedio',
   'Reduce la distancia y deja que sea el perro quien decida si se acerca. Pide a la persona que se ponga de lado, sin mirarlo fijamente, y que le ofrezca un premio con la mano abierta. Trabaja el autocontrol: sentado antes de saludar.',
   'Se acerca por voluntad propia o se queda relajado a 1 metro, y se sienta para saludar, en 4 de 5 encuentros.'),
  ('habituacion-personas', 'avanzado',
   'Practica con distintos tipos de personas (niños acompañados, personas con gorras o bastones) y en distintos lugares, con sesiones cortas y al ritmo del perro. Pide autocontrol (sentado) antes del saludo.',
   'Saluda con calma y autocontrol a varias personas distintas, en lugares distintos, en 4 de 5 encuentros.'),
  -- Habituación a otros perros
  ('habituacion-perros', 'facil',
   'Observa a otros perros desde una distancia en la que el tuyo esté relajado (que acepte premios y no ladre ni tire). Premia la calma y aléjate si se tensa. Elige perros tranquilos.',
   'Observa a otro perro desde la distancia de partida, relajado y sin ladrar ni tirar, en 4 de 5 ocasiones.'),
  ('habituacion-perros', 'intermedio',
   'Reduce la distancia poco a poco y practica pasar de largo junto a otro perro tranquilo. Premia que te mire a ti y los gestos relajados. Mantén la correa floja.',
   'Cruza a 3 metros de otro perro con la correa floja y sin ladrar, en 4 de 5 ocasiones.'),
  ('habituacion-perros', 'avanzado',
   'Organiza encuentros controlados con un perro conocido y tranquilo: saludos breves de 3 a 5 segundos, con la correa floja y pausas. Interrumpe con calma si hay tensión. Trabaja el autocontrol: sentado antes del saludo.',
   'Saluda y se separa con calma y autocontrol en 4 de 5 encuentros controlados.'),
  -- Habituación a entornos y autocontrol
  ('habituacion-entornos', 'facil',
   'Visita entornos nuevos y tranquilos (un parque a una hora tranquila, una calle poco transitada). Deja que explore a su ritmo, premia la calma y mantén la visita corta, de 5 a 10 minutos.',
   'Explora el entorno nuevo con curiosidad o calma y acepta premios, sin intentar huir, en 4 de 5 visitas.'),
  ('habituacion-entornos', 'intermedio',
   'Visita lugares con más estímulos (tráfico lejano, mercados al aire libre) a distancia. Pide ejercicios sencillos como Sentado para trabajar el autocontrol ante lo nuevo. Si se agobia, aléjate y vuelve al nivel anterior.',
   'Se mantiene receptivo y responde a Sentado en un entorno con estímulos moderados, en 4 de 5 visitas.'),
  ('habituacion-entornos', 'avanzado',
   'Practica en entornos concurridos (terrazas, calles con tráfico) con exposiciones graduales y pausas. Lleva premios de valor alto y observa su lenguaje corporal; reduce la intensidad si muestra miedo. Cada entorno nuevo puede requerir empezar desde un nivel más fácil.',
   'Se mantiene relajado y responde a las órdenes básicas en un entorno concurrido nuevo, en 3 de 5 visitas.')
) AS v (slug, difficulty, instructions, success_criteria) ON v.slug = e.slug
ON CONFLICT (exercise_id, difficulty) DO NOTHING;

-- Down Migration
-- Seguridad: no se elimina nada si hay ejercicios personalizados (datos de las personas usuarias). Los
-- predefinidos son datos de carga inicial y se eliminan con las tablas. Se bloquean las tablas antes de
-- comprobarlo para que ninguna fila entre entre la comprobación y el borrado. Nunca usar CASCADE aquí.
DO $$
BEGIN
  IF to_regclass('public.exercises') IS NOT NULL THEN
    LOCK TABLE public.exercises IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public.exercises WHERE user_id IS NOT NULL) THEN
      RAISE EXCEPTION 'No se puede revertir: la tabla exercises contiene ejercicios personalizados.';
    END IF;
  END IF;
END
$$;

DROP TABLE IF EXISTS public.exercise_levels;
DROP TABLE IF EXISTS public.exercises;
