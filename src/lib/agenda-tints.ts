/**
 * Couleur de fond des rendez-vous de l'agenda : une par client (toujours la même pour lui), pour
 * voir d'un coup d'œil qu'un rendez-vous est une autre personne. Deux rendez-vous qui se suivent
 * dans la colonne d'un membre n'ont jamais la même couleur s'ils sont pour deux clients différents.
 * La barre de gauche garde la couleur du membre.
 */
export const CLIENT_TINTS = [
  "#d4e4fb", // bleu
  "#f9d6e3", // rose
  "#d0ecd9", // vert
  "#fbe3b8", // ambre
  "#e1d6fa", // violet
  "#c9eaea", // turquoise
  "#f8d8c6", // pêche
  "#dfe3ec", // ardoise
] as const;

/** Nombre stable tiré d'un identifiant : un client garde sa couleur d'un jour à l'autre. */
function hash(value: string) {
  let result = 0;
  for (let index = 0; index < value.length; index++) result = (result * 31 + value.charCodeAt(index)) >>> 0;
  return result;
}

type Item = { id: string; customerId: string; staffId: string; startsAt: Date };

/** Couleur de chaque rendez-vous (par identifiant). */
export function clientTints(items: Item[]): Map<string, string> {
  const result = new Map<string, string>();
  const byStaff = new Map<string, Item[]>();
  for (const item of items) byStaff.set(item.staffId, [...(byStaff.get(item.staffId) ?? []), item]);
  for (const list of byStaff.values()) {
    let previous: { customerId: string; index: number } | null = null;
    for (const item of [...list].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
      let index = hash(item.customerId) % CLIENT_TINTS.length;
      // Client différent juste avant, même couleur : la suivante de la liste.
      if (previous && previous.customerId !== item.customerId && previous.index === index) {
        index = (index + 1) % CLIENT_TINTS.length;
      }
      result.set(item.id, CLIENT_TINTS[index]);
      previous = { customerId: item.customerId, index };
    }
  }
  return result;
}
