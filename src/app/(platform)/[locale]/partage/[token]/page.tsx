import { getTranslations, setRequestLocale } from "next-intl/server";
import { SharePasswordForm } from "@/components/documents/SharePasswordForm";
import { ui } from "@/components/ui/styles";
import { withTenant } from "@/db/access";
import { resolveLocale } from "@/i18n/translator";
import { formatBytes } from "@/lib/documents/format";
import { readShareLinkToken } from "@/lib/documents/share-link";
import { loadShare } from "@/modules/documents/sharing";

export const dynamic = "force-dynamic";

/** Document partagé par un établissement (sans compte) : ouvrir ou télécharger. */
export default async function SharePage({ params }: PageProps<"/[locale]/partage/[token]">) {
  const { locale: rawLocale, token } = await params;
  const locale = resolveLocale(rawLocale);
  setRequestLocale(locale);
  const t = await getTranslations("share");
  const link = readShareLinkToken(token);
  const share = link
    ? await withTenant(link.tenantId, (tx) => loadShare(tx, link), undefined, link.businessId).catch(
        () => null,
      )
    : null;

  if (!share || share.state !== "open") {
    const key = !share ? "invalid" : (share.state as "expired" | "revoked");
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <h1 className="font-display text-2xl font-semibold text-night">{t(`${key}Title`)}</h1>
        <p className="mt-3 text-ink-soft">{t(`${key}Text`, { business: share?.businessName ?? "" })}</p>
      </main>
    );
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(share.expiresAt);
  const fileUrl = `/api/partage/${token}`;

  return (
    <main className="mx-auto max-w-xl space-y-6 px-4 py-12 sm:py-16">
      <header className="space-y-2">
        <p className="text-sm font-medium uppercase tracking-[0.08em] text-ink-soft">
          {t("sharedBy", { business: share.businessName })}
        </p>
        <h1 className="break-words font-display text-[1.7rem] font-semibold leading-tight tracking-[-0.02em] text-night">
          {share.title}
        </h1>
        <p className="text-ink-soft">
          {t("details", { pages: share.pageCount ?? 0, size: formatBytes(share.bytes, locale), date })}
        </p>
      </header>
      {share.passwordHash ? (
        <SharePasswordForm url={fileUrl} title={share.title} />
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row">
          <a href={fileUrl} target="_blank" rel="noopener" className={`${ui.primaryButton} sm:w-auto`}>
            {t("open")}
          </a>
          <a href={`${fileUrl}?download=1`} className={`${ui.secondaryButton} sm:w-auto`}>
            {t("download")}
          </a>
        </div>
      )}
    </main>
  );
}
