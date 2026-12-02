import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "@/db/client";
import { plans, subscriptions, tenants } from "@/db/schema";
import { getTranslator, resolveLocale } from "@/i18n/translator";
import { AppError } from "@/modules/errors";
import { getPlatformSetting } from "@/modules/settings";
import type { BillingGateway } from "./gateway";
import { isLive } from "./subscriptions";
import { withVatCents } from "./vat";

/** Mois qu'on peut offrir en une fois. */
export const GIFT_MONTHS_MAX = 12;

export const giftMonthsInput = z.object({
  months: z.coerce.number().int().min(1).max(GIFT_MONTHS_MAX),
});

/**
 * Mois offerts par l'administratrice à un client abonné (geste commercial) : son compte Stripe
 * est crédité du prix de son pack pour ce nombre de mois, TVA comprise si elle s'ajoute. Le
 * crédit est déduit de ses prochaines factures : pendant l'essai, il s'ajoute à l'essai.
 * Même mécanisme que les mois offerts du parrainage. Il faut un abonnement par carte en cours.
 */
export async function giftMonths(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof giftMonthsInput>,
  gateway: BillingGateway | null,
) {
  const { months } = giftMonthsInput.parse(raw);
  if (!gateway) throw new AppError("billing_unavailable");
  const [row] = await tx
    .select({
      customerId: subscriptions.stripeCustomerId,
      subscriptionId: subscriptions.stripeSubscriptionId,
      status: subscriptions.status,
      priceCents: plans.priceCents,
      currency: plans.currency,
      locale: tenants.defaultLocale,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
    .where(eq(subscriptions.tenantId, tenantId));
  if (!row?.customerId || !row.subscriptionId || !isLive(row.status) || row.priceCents <= 0)
    throw new AppError("gift_needs_subscription");
  const vat = Number(await getPlatformSetting(tx, "vat_rate_percent"));
  const monthCents =
    (await getPlatformSetting(tx, "prices_display")) === "HT"
      ? withVatCents(row.priceCents, vat)
      : row.priceCents;
  const creditCents = monthCents * months;
  const t = await getTranslator(resolveLocale(row.locale));
  const credit = await gateway.creditCustomer({
    customerId: row.customerId,
    amountCents: creditCents,
    currency: row.currency,
    description: t("billing.giftCreditLabel", { months }),
    // Une offre par envoi du formulaire (le bouton est bloqué pendant l'envoi).
    idempotencyKey: `gift:${tenantId}:${randomUUID()}`,
  });
  return { months, creditCents, creditId: credit.id };
}
