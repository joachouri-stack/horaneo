/**
 * Longueurs maximales des textes longs : la même valeur sert à la règle de validation
 * et au compteur affiché sous le champ (« 245 / 280 »).
 */
export const TEXT_LIMITS = {
  serviceDescription: 1000,
  categoryDetails: 3000,
  businessBio: 2000,
  businessQuote: 280,
  staffBio: 2000,
  customerNotes: 2000,
  testimonialText: 1500,
  managerNote: 2000,
  /** Campagnes e-mail : objet, titre, texte. */
  campaignSubject: 150,
  campaignTitle: 120,
  campaignBody: 5000,
} as const;
