"use server";

import { redirect } from "next/navigation";
import { withTenant } from "@/db/access";
import { currentSiteTenant, publicLimits } from "@/lib/site/current";
import { optInToMarketing, readOffersOptInToken } from "@/modules/customers/unsubscribe";
import { SITE_PATHS } from "@/modules/site/paths";

/** Confirmation du lien « Recevoir nos offres » : la cliente donne elle-même son accord. */
export async function offersOptInAction(data: FormData) {
  const site = await currentSiteTenant();
  const target = readOffersOptInToken(String(data.get("t") ?? ""));
  if (!target || !publicLimits.customerLogin.attempt(`optin:${site.ip}`)) {
    redirect(`${SITE_PATHS.offersOptIn}?erreur=1`);
  }
  const done = await withTenant(
    site.tenantId,
    (tx) => optInToMarketing(tx, site.tenantId, target.customerId),
    undefined,
    target.businessId,
  );
  redirect(`${SITE_PATHS.offersOptIn}?${done ? "fait=1" : "erreur=1"}`);
}
