/** Réglages des campagnes e-mail de l'espace gérante. */
export const CAMPAIGN_AUDIENCE = {
  /** Choix proposés pour « Pas revenues depuis X mois ». */
  inactiveMonthsChoices: [1, 2, 3, 6, 9, 12, 18, 24] as readonly number[],
  /** Valeur proposée par défaut. */
  defaultInactiveMonths: 3,
  /** Destinataires montrés au plus dans « Voir les destinataires » (le nombre, lui, est exact). */
  previewLimit: 100,
  /** Clientes cochées au plus dans la liste pour une même campagne. */
  maxSelected: 1000,
} as const;

/** Envoi des campagnes, par la tâche planifiée (toutes les 5 minutes). */
export const CAMPAIGN_SENDING = {
  /** E-mails envoyés au plus à chaque passage, toutes campagnes confondues (rythme d'envoi). */
  perTick: 1500,
  /** Appels simultanés au service d'envoi. */
  concurrency: 8,
  /** Essais avant d'abandonner une adresse (erreur passagère du service d'envoi). */
  maxAttempts: 3,
  /**
   * Envoi interrompu (serveur arrêté pendant l'appel) : au-delà de ce délai, l'adresse est
   * marquée en échec plutôt que renvoyée, pour ne jamais envoyer deux fois le même e-mail.
   */
  staleClaimMinutes: 30,
  /** Fuseau du « jour » du plafond quotidien de la plateforme. */
  dayTimezone: "Europe/Paris",
  /** Programmation au plus tard, en jours. */
  maxScheduleDays: 90,
} as const;

/**
 * Protection de la réputation des envois : une campagne dont trop d'e-mails reviennent en
 * plainte (« courrier indésirable ») ou en adresse invalide suspend les campagnes de
 * l'établissement et alerte les administratrices. Seuils usuels des messageries.
 */
export const CAMPAIGN_SAFETY = {
  /** E-mails envoyés avant de juger une campagne (en dessous, quelques retours ne disent rien). */
  minSent: 50,
  /** Plaintes : au-delà de ce pourcentage des e-mails envoyés. */
  maxComplaintPercent: 0.3,
  /** Adresses invalides : au-delà de ce pourcentage des e-mails envoyés. */
  maxBouncePercent: 5,
  /** Campagnes surveillées encore ce nombre de jours après la fin de l'envoi (retours tardifs). */
  watchDays: 7,
  /** Campagnes montrées dans la vue admin. */
  adminListLimit: 100,
} as const;
