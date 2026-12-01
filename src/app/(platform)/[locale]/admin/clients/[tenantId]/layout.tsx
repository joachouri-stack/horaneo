import { getTranslations, setRequestLocale } from "next-intl/server";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { TenantTabs } from "@/components/admin/TenantTabs";
import { BackLink } from "@/components/manager/BackLink";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/translator";
import { loadTenantOverview } from "@/lib/admin/tenant";
import { requireAdmin } from "@/lib/auth/session";
import { tenantSiteUrl } from "@/lib/tenancy/urls";
import { createPreviewToken, PREVIEW_PARAM, PREVIEW_TTL_SECONDS } from "@/lib/tenancy/preview";
import { authSecret } from "@/config/env";

const headerLink =
  "inline-flex min-h-11 items-center rounded-lg px-2 text-[0.95rem] font-medium text-accent hover:bg-white";

/** En-tête commun aux écrans d'un client : nom, statut, lien vers le site, onglets. */
export default async function TenantAdminLayout({
  children,
  params,
}: LayoutProps<"/[locale]/admin/clients/[tenantId]">) {
  const { locale: rawLocale, tenantId } = await params;
  const locale = resolveLocale(rawLocale);
  setRequestLocale(locale);
  await requireAdmin(locale);
  const [t, overview] = await Promise.all([getTranslations("admin.tenant"), loadTenantOverview(tenantId)]);
  const primary = overview.domains.find((domain) => domain.isPrimary);

  return (
    <main id="contenu" className="mx-auto max-w-6xl space-y-3 px-4 py-4 sm:space-y-4 sm:py-6 lg:mx-0 lg:px-8">
      {/* En-tête compact sur téléphone : retour, nom et statut, puis les deux liens sur une ligne. */}
      <BackLink href="/admin/clients">{t("backToList")}</BackLink>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-2xl font-extrabold sm:text-3xl">{overview.tenant.name}</h1>
          <StatusBadge status={overview.tenant.status} />
        </div>
        <div className="-ml-2 flex flex-wrap items-center gap-x-1 sm:ml-0">
          <Link href={`/espace/${tenantId}`} className={headerLink}>
            {t("viewAsClient")} →
          </Link>
          {primary && (
            <a
              href={
                overview.tenant.status === "draft"
                  ? `${tenantSiteUrl(primary.hostname)}/?${PREVIEW_PARAM}=${createPreviewToken(tenantId, authSecret())}`
                  : tenantSiteUrl(primary.hostname)
              }
              target="_blank"
              rel="noreferrer"
              className={headerLink}
            >
              {overview.tenant.status === "draft"
                ? t("preview", { hours: Math.round(PREVIEW_TTL_SECONDS / 3600) })
                : t("viewSite")}{" "}
              ↗
            </a>
          )}
        </div>
      </div>
      <TenantTabs tenantId={tenantId} />
      <div className="space-y-6 pt-2">{children}</div>
    </main>
  );
}
