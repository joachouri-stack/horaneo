import { eq } from "drizzle-orm";
import { SMS_OPTION_CODE } from "@/config/billing";
import type { Transaction } from "@/db/client";
import { planOptions } from "@/db/schema";
import { AppError } from "@/modules/errors";
import type { BillingGateway } from "./gateway";
import { listTenantOptions } from "./options";
import { getSubscription, isLive } from "./subscriptions";
import { setTenantOption } from "./tenant-options";

/**
 * Option « Rappels par SMS », activée ou coupée par la gérante depuis son espace
 * (rôle plateforme : l'option devient une ligne de son abonnement Stripe). Elle
 * n'est proposée que si l'admin l'a mise en vente avec un tarif, et seulement
 * aux sites qui ont un abonnement payant en cours : jamais de SMS offerts par
 * erreur. Le nombre de SMS par mois est celui réglé sur l'option.
 */

/** Fiche de l'option et état pour ce site (null si l'option n'existe pas). */
export async function smsOptionState(tx: Transaction, tenantId: string) {
  const [option] = await tx.select().from(planOptions).where(eq(planOptions.code, SMS_OPTION_CODE));
  if (!option) return null;
  const active = (await listTenantOptions(tx, tenantId)).some((row) => row.option.id === option.id);
  const subscription = await getSubscription(tx, tenantId);
  const live = subscription && isLive(subscription.status) ? subscription : null;
  /** Mise en vente par l'admin, avec un tarif. */
  const forSale = option.isActive && option.isAvailable && (option.priceCents ?? 0) > 0;
  return {
    option,
    active,
    forSale,
    smsPerMonth: option.limits.smsPerMonth ?? 0,
    /** En vente, et un abonnement mensuel en cours auquel l'ajouter. */
    orderable: forSale && Boolean(live?.stripeSubscriptionId) && live?.billingInterval !== "year",
    /** Abonnement à l'année : les options se facturent chaque mois. */
    yearly: live?.billingInterval === "year",
  };
}

export async function setSmsOption(
  tx: Transaction,
  tenantId: string,
  input: { active: boolean },
  gateway: BillingGateway | null,
) {
  const state = await smsOptionState(tx, tenantId);
  if (!state) throw new AppError("option_unavailable");
  if (input.active === state.active) return { changed: false };
  if (input.active) {
    if (state.yearly) throw new AppError("option_monthly_only");
    if (!state.orderable) throw new AppError("option_unavailable");
  }
  return setTenantOption(tx, tenantId, { code: SMS_OPTION_CODE, active: input.active }, gateway);
}
