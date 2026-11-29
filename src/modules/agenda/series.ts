/**
 * Rendez-vous répétés : dates d'une série (AAAA-MM-JJ, fuseau de l'établissement). Calcul pur,
 * le même dans le formulaire (aperçu) et à l'enregistrement.
 */

/** Rendez-vous répétés : au plus ce nombre par série. */
export const MAX_SERIES_LENGTH = 26;

/** Rythmes proposés (en semaines) et durées (en mois). */
export const REPEAT_WEEKS = [1, 2, 4] as const;
export const REPEAT_MONTHS = [1, 2, 3, 6] as const;

const toDate = (day: string) => new Date(`${day}T12:00:00Z`);
const toDay = (value: Date) => value.toISOString().slice(0, 10);

/** Même jour, `months` mois plus tard (fin de mois ramenée au dernier jour). */
function plusMonths(day: string, months: number) {
  const value = toDate(day);
  const target = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + months, 1, 12));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12)).getUTCDate();
  target.setUTCDate(Math.min(value.getUTCDate(), lastDay));
  return toDay(target);
}

/**
 * Dates de la série : la première, puis toutes les `everyWeeks` semaines, tant qu'on reste dans
 * les `months` mois qui suivent (dernier jour compris), au plus MAX_SERIES_LENGTH.
 */
export function seriesDates(first: string, everyWeeks: number, months: number): string[] {
  const end = plusMonths(first, months);
  const dates: string[] = [];
  for (let value = toDate(first); toDay(value) <= end && dates.length < MAX_SERIES_LENGTH;) {
    dates.push(toDay(value));
    value = new Date(value.getTime() + everyWeeks * 7 * 86_400_000);
  }
  return dates;
}
