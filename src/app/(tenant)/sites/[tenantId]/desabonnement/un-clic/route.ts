import { withTenant } from "@/db/access";
import { currentSiteTenant, publicLimits } from "@/lib/site/current";
import { optOutOfMarketing, readUnsubscribeToken } from "@/modules/customers/unsubscribe";

/**
 * Désinscription en un clic depuis la messagerie (bouton « Se désinscrire » de Gmail, Yahoo…,
 * RFC 8058) : l'e-mail porte les en-têtes List-Unsubscribe (cette adresse) et
 * List-Unsubscribe-Post. La messagerie envoie une requête POST, sans cookie ni page : l'accord
 * est retiré tout de suite et inscrit à l'historique. Seul POST agit : un passage sur le lien
 * (antivirus, aperçu) ne désinscrit personne.
 */
export async function POST(request: Request) {
  const site = await currentSiteTenant();
  const target = readUnsubscribeToken(new URL(request.url).searchParams.get("t") ?? "");
  if (!target) return new Response(null, { status: 400 });
  if (!publicLimits.customerLogin.attempt(`unsubscribe:${site.ip}`))
    return new Response(null, { status: 429 });
  const done = await withTenant(
    site.tenantId,
    (tx) => optOutOfMarketing(tx, site.tenantId, target.customerId),
    undefined,
    target.businessId,
  );
  return new Response(null, { status: done ? 200 : 404 });
}
