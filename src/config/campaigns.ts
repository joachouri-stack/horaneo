/** Réglages des campagnes e-mail de l'espace gérante. */
export const CAMPAIGN_AUDIENCE = {
  /** Choix proposés pour « Pas revenues depuis X mois ». */
  inactiveMonthsChoices: [1, 2, 3, 6, 9, 12, 18, 24] as readonly number[],
  /** Valeur proposée par défaut. */
  defaultInactiveMonths: 3,
  /** Destinataires montrés au plus dans « Voir les destinataires » (le nombre, lui, est exact). */
  previewLimit: 100,
} as const;
