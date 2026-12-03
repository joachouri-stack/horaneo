import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { authSecret } from "@/config/env";
import type { Transaction } from "@/db/client";
import { customers } from "@/db/schema";
import { SITE_PATHS } from "@/modules/site/paths";
import { setMarketingConsent } from "./consent";

/**
 * Lien « Ne plus recevoir nos offres » des e-mails commerciaux (relance, anniversaire) : il porte
 * l'entreprise, la fiche du client et une signature calculée avec la clé secrète du serveur, sans
 * rien stocker. Le suivre puis confirmer retire son accord pour les offres (e-mail et
 * SMS) ; les messages liés à ses rendez-vous continuent.
 */

const UUID = /^[0-9a-f-]{36}$/i;

type Target = { businessId: string; customerId: string };

/** Usage du lien : se désinscrire, ou s'inscrire aux offres (deux clés différentes). */
type Purpose = "marketing-unsubscribe" | "marketing-optin";

function sign({ businessId, customerId }: Target, purpose: Purpose = "marketing-unsubscribe") {
  const key = Buffer.from(hkdfSync("sha256", authSecret(), purpose, "v1", 32));
  return createHmac("sha256", key).update(`${businessId}.${customerId}`).digest("base64url").slice(0, 32);
}

export function unsubscribeToken(target: Target, purpose: Purpose = "marketing-unsubscribe") {
  return `${target.businessId}.${target.customerId}.${sign(target, purpose)}`;
}

/**
 * Adresses de désinscription d'un e-mail d'offres, sur le site de l'établissement : la page
 * (lien en bas de l'e-mail, un bouton à confirmer) et l'adresse en un clic des messageries.
 */
export function unsubscribeUrls(siteUrl: string, target: Target) {
  const token = unsubscribeToken(target);
  return {
    page: `${siteUrl}${SITE_PATHS.unsubscribe}?t=${token}`,
    oneClick: `${siteUrl}${SITE_PATHS.unsubscribeOneClick}?t=${token}`,
  };
}

/** Entreprise et fiche du client désignées par le lien, ou null si le lien est faux. */
export function readUnsubscribeToken(
  token: string,
  purpose: Purpose = "marketing-unsubscribe",
): Target | null {
  const [businessId, customerId, signature] = token.split(".");
  if (!businessId || !customerId || !signature || !UUID.test(businessId) || !UUID.test(customerId))
    return null;
  const expected = Buffer.from(sign({ businessId, customerId }, purpose));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return { businessId, customerId };
}

/**
 * Retire l'accord du client pour recevoir des offres, inscrit à l'historique (origine
 * « désinscription »). Faux si la fiche n'existe pas ; vrai aussi s'il était déjà désinscrit.
 */
export async function optOutOfMarketing(
  tx: Transaction,
  tenantId: string,
  customerId: string,
  now = new Date(),
) {
  const [found] = await tx
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.tenantId, tenantId), eq(customers.id, customerId)));
  if (!found) return false;
  await setMarketingConsent(tx, tenantId, [customerId], { granted: false, source: "unsubscribe" }, now);
  return true;
}

/**
 * Lien « Recevoir nos offres » des e-mails de rendez-vous (confirmation, rappel) : la cliente
 * qui le suit puis confirme donne elle-même son accord, inscrit à l'historique.
 */
export function offersOptInUrl(siteUrl: string, target: Target) {
  return `${siteUrl}${SITE_PATHS.offersOptIn}?t=${unsubscribeToken(target, "marketing-optin")}`;
}

export function readOffersOptInToken(token: string) {
  return readUnsubscribeToken(token, "marketing-optin");
}

/**
 * Accord donné par la cliente avec le lien « Recevoir nos offres ». Faux si la fiche n'existe
 * pas, est effacée ou bloquée par l'établissement ; vrai aussi si elle était déjà d'accord.
 */
export async function optInToMarketing(
  tx: Transaction,
  tenantId: string,
  customerId: string,
  now = new Date(),
) {
  const [found] = await tx
    .select({ blockedAt: customers.blockedAt, anonymizedAt: customers.anonymizedAt })
    .from(customers)
    .where(and(eq(customers.tenantId, tenantId), eq(customers.id, customerId)));
  if (!found || found.blockedAt || found.anonymizedAt) return false;
  await setMarketingConsent(tx, tenantId, [customerId], { granted: true, source: "offers_link" }, now);
  return true;
}
