// Formato de los datos de una mascota para mostrarlos (español).

export const formatSex = (sex: 'macho' | 'hembra' | null): string | null =>
  sex === 'macho' ? 'Macho' : sex === 'hembra' ? 'Hembra' : null;

export const formatWeight = (weightKg: number | null): string | null =>
  weightKg === null
    ? null
    : `${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(weightKg)} kg`;

// `birthDate` llega como YYYY-MM-DD (sin zona horaria): se formatea en UTC para no desplazar el día.
export const formatBirthDate = (birthDate: string | null): string | null => {
  if (birthDate === null) return null;
  const [year, month, day] = birthDate.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return null;
  return new Intl.DateTimeFormat('es-ES', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
};
