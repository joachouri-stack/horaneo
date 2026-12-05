/** Textes du formulaire de forfait (PackageFields), préparés côté serveur. */
export const PACKAGE_LABELS = [
  "name",
  "namePlaceholder",
  "services",
  "servicesHint",
  "noneSelected",
  "total",
  "price",
  "priceHint",
  "minutes",
  "hours",
  "hoursMinutes",
  "description",
  "category",
  "noCategory",
  "active",
  "activeHint",
  "onlineBookable",
  "onlineBookableHint",
] as const;
export type PackageLabel = (typeof PACKAGE_LABELS)[number];
