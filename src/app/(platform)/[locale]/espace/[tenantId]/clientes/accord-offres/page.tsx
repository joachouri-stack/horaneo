import { getTranslations } from "next-intl/server";
import { ConsentBulkForm } from "@/components/manager/ConsentBulkForm";
import { panel } from "@/components/manager/DashboardWidgets";
import { managerPage } from "@/lib/manager/page";
import { emailReach, grantableCustomers } from "@/modules/customers/consent";

/**
 * Accord des clientes pour recevoir les offres : combien l'établissement peut en joindre par
 * e-mail, pourquoi les autres non, et « Marquer comme ayant accepté les offres » (gérante seulement).
 */
export default async function ConsentPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/clientes/accord-offres">) {
  const page = await managerPage(params, "owner");
  const t = await getTranslations("manager.customers.consentBulk");
  const [reach, grantable] = await page.db((tx) =>
    Promise.all([emailReach(tx, page.tenantId), grantableCustomers(tx, page.tenantId)]),
  );
  const reasons = [
    { key: "noConsent", value: reach.noConsent },
    { key: "noEmail", value: reach.noEmail },
    { key: "optedOut", value: reach.optedOut },
    { key: "blocked", value: reach.blocked },
  ] as const;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("title")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("intro")}</p>
      </div>

      <section aria-labelledby="reach" className={panel}>
        <h2 id="reach" className="font-display text-[1.1rem] font-semibold text-night">
          {t("reachTitle")}
        </h2>
        <p className="mt-3 font-display text-[2rem] font-semibold leading-none text-night tabular-nums">
          {reach.reachable}
          <span className="ml-2 text-base font-normal text-ink-soft">
            {t("reachOf", { total: reach.total })}
          </span>
        </p>
        <p className="mt-1 text-sm text-ink-soft">{t("reachHint")}</p>
        <ul className="mt-4 divide-y divide-hairline rounded-2xl bg-mist-50 text-sm">
          {reasons.map((reason) => (
            <li key={reason.key} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
              <span className="text-ink">{t(`reason.${reason.key}`)}</span>
              <span className="font-semibold text-night tabular-nums">{reason.value}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="mark" className={panel}>
        <h2 id="mark" className="font-display text-[1.1rem] font-semibold text-night">
          {t("markTitle")}
        </h2>
        <p className="mt-1 mb-4 text-sm text-ink-soft">{t("markIntro")}</p>
        {grantable.total === 0 ? (
          <p className="text-ink-soft">{t("nothing")}</p>
        ) : (
          <ConsentBulkForm tenantId={page.tenantId} rows={grantable.rows} total={grantable.total} />
        )}
      </section>
    </div>
  );
}
