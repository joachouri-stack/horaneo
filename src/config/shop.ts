/** Boutique (solution Commerce). */
export const SHOP = {
  /** Minutes pendant lesquelles le stock d'une commande est réservé en attendant le paiement. */
  holdMinutes: 30,
  /** Jours pendant lesquels un produit ajouté porte l'étiquette « Nouveau » sur le site. */
  newForDays: 30,
  /** Montant minimal d'une commande, en centimes (en dessous, le paiement par carte est refusé). */
  minimumOrderCents: 50,
} as const;
