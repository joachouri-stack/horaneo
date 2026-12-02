import { and, eq } from "drizzle-orm";
import type { Transaction } from "@/db/client";
import { tenantDomains } from "@/db/schema";
import { tenantSiteUrl } from "@/lib/tenancy/urls";
import { SITE_PATHS } from "./paths";

/** Adresse de la page de réservation du site (domaine principal), pour un message à un client. */
export async function siteBookingUrl(tx: Transaction, tenantId: string) {
  const [primary] = await tx
    .select({ hostname: tenantDomains.hostname })
    .from(tenantDomains)
    .where(and(eq(tenantDomains.tenantId, tenantId), eq(tenantDomains.isPrimary, true)));
  return primary ? `${tenantSiteUrl(primary.hostname)}${SITE_PATHS.booking}` : null;
}
