import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "@/db/client";
import { orders, trialOffers } from "@/db/schema";
import { AppError } from "@/modules/errors";

/**
 * Essai gratuit offert à une future cliente, retenu par son adresse e-mail.
 * À sa commande, la page de paiement Stripe affiche directement cet essai
 * (premier prélèvement à la fin), au lieu de l'essai habituel s'il est plus court.
 * L'offre est consommée par le paiement de la commande. Rôle plateforme uniquement.
 */

export const TRIAL_OFFER_MAX_MONTHS = 12;

export const trialOfferInput = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  months: z.coerce.number().int().min(1).max(TRIAL_OFFER_MAX_MONTHS),
});

/** Ajoute (ou remplace, tant qu'elle n'a pas servi) l'essai offert à cette adresse. */
export async function saveTrialOffer(tx: Transaction, raw: unknown) {
  const parsed = trialOfferInput.safeParse(raw);
  if (!parsed.success) throw new AppError("invalid", String(parsed.error.issues[0]?.path[0] ?? ""));
  const { email, months } = parsed.data;
  const [existing] = await tx.select().from(trialOffers).where(eq(trialOffers.email, email));
  if (existing?.usedAt) throw new AppError("trial_offer_used", "email");
  const [offer] = existing
    ? await tx
        .update(trialOffers)
        .set({ months, updatedAt: new Date() })
        .where(eq(trialOffers.id, existing.id))
        .returning()
    : await tx.insert(trialOffers).values({ email, months }).returning();
  return offer;
}

/** Retire un essai offert qui n'a pas encore servi. */
export async function deleteTrialOffer(tx: Transaction, offerId: string) {
  const [removed] = await tx
    .delete(trialOffers)
    .where(and(eq(trialOffers.id, offerId), isNull(trialOffers.usedAt)))
    .returning();
  if (!removed) throw new AppError("not_found");
  return removed;
}

/** Essais offerts (admin), les plus récents d'abord. */
export async function listTrialOffers(tx: Transaction) {
  return tx
    .select({ offer: trialOffers, businessName: orders.businessName })
    .from(trialOffers)
    .leftJoin(orders, eq(orders.id, trialOffers.orderId))
    .orderBy(desc(trialOffers.createdAt));
}

/**
 * Page de commande : essai offert encore valable, retrouvé par le lien envoyé à la
 * cliente (identifiant de l'offre) ou par l'adresse de la personne connectée.
 */
export async function findOpenTrialOffer(
  tx: Transaction,
  input: { offerId?: string | null; email?: string | null },
) {
  const byId = input.offerId && z.uuid().safeParse(input.offerId).success ? input.offerId : null;
  const email = input.email?.trim().toLowerCase() || null;
  if (!byId && !email) return null;
  const [offer] = await tx
    .select()
    .from(trialOffers)
    .where(
      and(
        // Connectée : seule l'offre de son adresse compte (le lien d'une autre est ignoré).
        email ? eq(trialOffers.email, email) : eq(trialOffers.id, byId!),
        isNull(trialOffers.usedAt),
      ),
    );
  return offer ?? null;
}

/** Fin d'un essai de `months` mois à partir de `now`, en jours (au moins 1). */
export function trialDaysFor(months: number, now: Date) {
  const end = new Date(now);
  end.setUTCMonth(end.getUTCMonth() + months);
  return Math.max(1, Math.round((end.getTime() - now.getTime()) / 86_400_000));
}

/**
 * Commande en cours : essai offert à cette adresse (non utilisé), relié à la commande.
 * Renvoie le nombre de jours d'essai, ou null sans offre.
 */
export async function trialOfferDaysForOrder(
  tx: Transaction,
  input: { email: string | null; orderId: string },
  now = new Date(),
) {
  if (!input.email) return null;
  const [offer] = await tx
    .update(trialOffers)
    .set({ orderId: input.orderId, updatedAt: now })
    .where(and(eq(trialOffers.email, input.email.trim().toLowerCase()), isNull(trialOffers.usedAt)))
    .returning();
  return offer ? trialDaysFor(offer.months, now) : null;
}

/** Commande payée : l'essai offert a servi. */
export async function consumeTrialOffer(tx: Transaction, orderId: string, now = new Date()) {
  await tx
    .update(trialOffers)
    .set({ usedAt: now, updatedAt: now })
    .where(and(eq(trialOffers.orderId, orderId), isNull(trialOffers.usedAt)));
}
