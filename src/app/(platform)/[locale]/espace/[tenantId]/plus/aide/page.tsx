import { getTranslations } from "next-intl/server";
import { ui } from "@/components/ui/styles";
import { env } from "@/config/env";
import { managerPage } from "@/lib/manager/page";
import { Link } from "@/i18n/navigation";

/** Aide : contact de l'assistance (e-mail ; WhatsApp prioritaire selon le pack), demandes à l'équipe et questions fréquentes. */
export default async function HelpPage({ params }: PageProps<"/[locale]/espace/[tenantId]/plus/aide">) {
  const page = await managerPage(params, "agenda");
  const t = await getTranslations("manager.help");
  const config = env();
  const email = config.SUPPORT_EMAIL ?? `support@${config.MAIN_DOMAIN}`;
  const whatsapp = page.tenant.features.whatsappSupport && config.SUPPORT_WHATSAPP;
  return (
    <div className="space-y-6">
      <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
        {t("title")}
      </h1>
      <div className="grid gap-3 sm:grid-cols-2">
        <a
          href={`mailto:${email}?subject=${encodeURIComponent(page.tenant.name)}`}
          className={ui.secondaryButton}
        >
          {t("email")}
        </a>
        {whatsapp && (
          <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer" className={ui.primaryButton}>
            {t("whatsapp")}
          </a>
        )}
      </div>
      {/* Demandes à l'équipe (question, changement sur le site) : réunies ici avec l'aide. */}
      <Link
        href={`${page.base}/plus/demandes`}
        className="flex items-center justify-between gap-3 rounded-[1.25rem] border border-hairline bg-white p-4 transition hover:border-accent-line"
      >
        <span className="min-w-0">
          <span className="block font-medium text-night">{t("request")}</span>
          <span className="block text-sm text-ink-soft">{t("requestHint")}</span>
        </span>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-4 shrink-0 text-ink-soft/60"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m9 6 6 6-6 6" />
        </svg>
      </Link>
      <section className={ui.card}>
        <h2 className="text-lg font-semibold">{t("faq")}</h2>
        <dl className="mt-3 space-y-4">
          {(["1", "2", "3"] as const).map((n) => (
            <div key={n}>
              <dt className="font-semibold">{t(`q${n}`)}</dt>
              <dd className="text-ink/80">{t(`a${n}`)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
