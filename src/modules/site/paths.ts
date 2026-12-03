/**
 * Adresses des pages d'un site client (un seul endroit pour les changer).
 * Elles sont relatives au domaine du client : institut-lea.fr/prestations.
 */
export const SITE_PATHS = {
  home: "/",
  services: "/prestations",
  about: "/etablissement",
  story: "/a-propos",
  gallery: "/galerie",
  testimonials: "/avis",
  practical: "/infos-pratiques",
  legal: "/mentions-legales",
  privacy: "/confidentialite",
  cancellation: "/conditions-annulation",
  giftCard: "/carte-cadeau",
  /** Boutique (solution Commerce) : produits en vente, fiche produit, panier. */
  shop: "/boutique",
  cart: "/panier",
  booking: "/reserver",
  /** Gestion d'un rendez-vous par le lien reçu : /rendez-vous/<jeton>. */
  appointment: "/rendez-vous",
  /** Espace des clientes : leurs rendez-vous, cartes cadeaux et fidélité. */
  account: "/mes-rendez-vous",
  /** Lien des e-mails d'offres : ne plus en recevoir (/desabonnement?t=<jeton>). */
  unsubscribe: "/desabonnement",
  /** Désinscription en un clic par la messagerie (POST, en-tête List-Unsubscribe-Post). */
  unsubscribeOneClick: "/desabonnement/un-clic",
  /** Lien des e-mails de rendez-vous : recevoir les offres (/recevoir-nos-offres?t=<jeton>). */
  offersOptIn: "/recevoir-nos-offres",
  /** Accès des professionnelles à leur espace de gestion (renvoie vers la connexion). */
  pro: "/espace-pro",
} as const;

export type SitePathKey = keyof typeof SITE_PATHS;

/**
 * Version de la fiche d'application et des icônes : l'augmenter quand leur dessin
 * change. Les adresses changent alors, et les téléphones ne gardent pas l'ancienne
 * version en mémoire.
 */
const APP_VERSION = 3;

/** Fiche d'application et icônes : le site s'installe sur l'écran d'accueil (hors plan du site). */
export const APP_PATHS = {
  manifest: `/app-manifest?v=${APP_VERSION}`,
  icon: (size: number) => `/app-icon/${size}?v=${APP_VERSION}`,
  maskableIcon: (size: number) => `/app-icon/${size}?v=${APP_VERSION}&maskable=1`,
} as const;

/** Fichier d'agenda d'un rendez-vous (sans extension : les adresses à point ne passent pas par le site). */
export const appointmentCalendarPath = (token: string) => `${SITE_PATHS.appointment}/${token}/agenda`;

export const categoryPath = (slug: string) => `${SITE_PATHS.services}/${slug}`;

/** Fiche d'un produit de la boutique : /boutique/<identifiant>. */
export const productPath = (productId: string) => `${SITE_PATHS.shop}/${productId}`;

/** Page d'une professionnelle (entreprise) : /avec/laila. */
export const businessPath = (slug: string) => `/avec/${slug}`;
