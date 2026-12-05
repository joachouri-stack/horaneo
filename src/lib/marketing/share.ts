import { cache } from "react";
import { getTranslations } from "next-intl/server";
import { env } from "@/config/env";
import { withPlatform } from "@/db/access";
import { pickLocalized } from "@/i18n/locales";
import type { Locale } from "@/i18n/locales";
import { formatMoney } from "@/lib/format";
import { listPublicPlans } from "@/modules/billing/plans";
import { getPlatformSettings } from "@/modules/settings";

/**
 * Ce qui donne envie d'ouvrir un lien du site commercial partagé (WhatsApp, Facebook,
 * LinkedIn…) : le pack d'entrée et son prix, l'essai gratuit, l'absence d'engagement et le
 * délai de mise en ligne. Tout vient des packs et des réglages de l'admin, rien n'est écrit en dur.
 */
export const shareFacts = cache(async (locale: Locale) => {
  return withPlatform(async (tx) => {
    const settings = await getPlatformSettings(tx, [
      "prices_display",
      "trial_days",
      "commitment_months",
      "offer_no_commitment",
      "go_live_delay_days",
    ]);
    // Le pack payant le moins cher : celui du « Dès … par mois » de l'accueil.
    const entry = (await listPublicPlans(tx))
      .filter((plan) => plan.priceCents > 0)
      .sort((a, b) => a.priceCents - b.priceCents)[0];
    return {
      plan: entry ? pickLocalized(entry.name, locale) : "",
      price: entry ? formatMoney(entry.priceCents, entry.currency, locale) : "",
      display: String(settings.prices_display),
      trialDays: Number(settings.trial_days),
      noCommitment: Number(settings.commitment_months) === 0 || Boolean(settings.offer_no_commitment),
      goLiveDays: Number(settings.go_live_delay_days),
    };
  });
});

/** Titre et description de l'aperçu d'un lien partagé (balises Open Graph). */
export async function shareTexts(locale: Locale) {
  const [t, facts] = await Promise.all([
    getTranslations({ locale, namespace: "metadata.share" }),
    shareFacts(locale),
  ]);
  const product = env().PRODUCT_NAME;
  return {
    title: t("title", { product }),
    description: t("description", {
      plan: facts.plan,
      price: facts.price,
      display: facts.display,
      days: facts.trialDays,
      free: facts.noCommitment ? "yes" : "no",
      live: facts.goLiveDays,
      hasPrice: facts.price ? "yes" : "no",
    }),
  };
}
