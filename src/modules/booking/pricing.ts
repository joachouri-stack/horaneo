/**
 * Totaux d'un rendez-vous (1 à 3 prestations) et acompte.
 * Choix validés : les durées s'additionnent ; les temps de battement aussi,
 * placés à la fin ; l'acompte se calcule sur le total après réduction.
 */

export type PricedService = {
  durationMinutes: number;
  bufferMinutes: number;
  priceCents: number;
  currency: string;
};

export function computeTotals(services: PricedService[]) {
  if (services.length === 0) throw new Error("Aucune prestation");
  const currency = services[0].currency;
  if (services.some((service) => service.currency !== currency)) throw new Error("Devises différentes");
  return {
    durationMinutes: services.reduce((sum, service) => sum + service.durationMinutes, 0),
    bufferMinutes: services.reduce((sum, service) => sum + service.bufferMinutes, 0),
    totalCents: services.reduce((sum, service) => sum + service.priceCents, 0),
    currency,
  };
}

/**
 * Pause entre deux rendez-vous (réglage de l'établissement) : le temps gardé libre après le
 * rendez-vous est au moins cette pause. Les temps de battement des prestations s'appliquent s'ils
 * sont plus longs ; les deux ne s'additionnent pas.
 */
export function withBreak<T extends { bufferMinutes: number }>(totals: T, breakMinutes: number): T {
  return { ...totals, bufferMinutes: Math.max(totals.bufferMinutes, breakMinutes) };
}

export type DepositSettings = {
  depositEnabled: boolean;
  depositType: "percent" | "fixed";
  depositValue: number;
  /** « often_absent » : acompte demandé seulement aux clients souvent absents. */
  depositScope?: "all" | "often_absent";
};

/**
 * Acompte en centimes (0 si désactivé ou si le pack n'inclut pas le paiement en ligne).
 * Acompte réservé aux clients souvent absents : 0 pour les autres (et tant que le client n'est
 * pas connu, ex. aperçu d'un code promo).
 */
export function computeDeposit(
  totalCents: number,
  settings: DepositSettings,
  onlinePaymentAvailable: boolean,
  oftenAbsent = false,
): number {
  if (!settings.depositEnabled || !onlinePaymentAvailable || totalCents <= 0) return 0;
  if (settings.depositScope === "often_absent" && !oftenAbsent) return 0;
  const amount =
    settings.depositType === "percent"
      ? Math.round((totalCents * settings.depositValue) / 100)
      : Math.min(settings.depositValue, totalCents);
  return Math.max(0, Math.min(amount, totalCents));
}
