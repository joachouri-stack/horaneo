import type { Metadata } from "next";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/site/blocks";
import { getSite } from "@/lib/site/load";
import { readOffersOptInToken } from "@/modules/customers/unsubscribe";
import { offersOptInAction } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.offersOptIn");
  return { title: t("title"), robots: { index: false, follow: false } };
}

/**
 * Lien « Recevoir nos offres » des e-mails de rendez-vous : la cliente confirme d'un bouton
 * (un simple passage sur le lien, par un logiciel de messagerie, n'inscrit personne).
 */
export default async function OffersOptInPage({
  params,
  searchParams,
}: PageProps<"/sites/[tenantId]/recevoir-nos-offres">) {
  const site = await getSite((await params).tenantId);
  const query = await searchParams;
  const t = await getTranslations("site.offersOptIn");
  const token = typeof query.t === "string" ? query.t : "";
  const state = query.fait ? "done" : query.erreur || !readOffersOptInToken(token) ? "invalid" : "confirm";
  return (
    <main id="contenu" className="mx-auto max-w-xl px-4 py-12">
      <PageTitle title={t("title")} />
      <div className="space-y-5 text-site-text">
        {state === "done" && <p role="status">{t("done", { name: site.tenant.name })}</p>}
        {state === "invalid" && <p role="alert">{t("invalid", { name: site.tenant.name })}</p>}
        {state === "confirm" && (
          <form action={offersOptInAction} className="space-y-5">
            <input type="hidden" name="t" value={token} />
            <p>{t("intro", { name: site.tenant.name })}</p>
            <SubmitButton className="inline-flex min-h-12 items-center justify-center rounded-xl bg-site-button px-5 font-semibold text-site-on-button">
              {t("confirm")}
            </SubmitButton>
          </form>
        )}
      </div>
    </main>
  );
}
