import { getTranslations } from "next-intl/server";
import type { InvoiceSeller } from "@/db/schema";
import { Link } from "@/i18n/navigation";

/**
 * En-tête du modèle de facture et de devis, tel qu'il sera imprimé : logo, nom et
 * coordonnées de l'entreprise, déjà remplis. Lien vers le modèle pour la gérante.
 */
export async function TemplateHeader({
  seller,
  logo,
  editHref,
  showVat,
}: {
  seller: InvoiceSeller;
  /** Logo en data URL (PNG), ou null. */
  logo: string | null;
  /** Lien « Modifier le modèle » (gérante seulement). */
  editHref: string | null;
  showVat: boolean;
}) {
  const t = await getTranslations("manager.documents.invoices.template");
  const lines = [
    seller.legalName && seller.legalName !== seller.name ? seller.legalName : null,
    seller.address,
    seller.siret ? t("siret", { value: seller.siret }) : null,
    showVat && seller.vatNumber ? t("vatNumber", { value: seller.vatNumber }) : null,
    seller.email,
    seller.phone,
  ].filter((line): line is string => Boolean(line));
  return (
    <section
      aria-labelledby="template-header"
      className="rounded-[1.4rem] border border-hairline bg-white p-5 shadow-[0_1px_2px_rgba(15,24,48,.04)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id="template-header" className="text-sm font-medium text-ink-soft">
          {t("title")}
        </h2>
        {editHref && (
          <Link
            href={editHref}
            className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline sm:min-h-0"
          >
            {t("edit")}
          </Link>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-start gap-4">
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- image locale en data URL
          <img src={logo} alt={t("logoAlt")} className="max-h-16 max-w-40 object-contain" />
        ) : (
          <span className="flex h-16 w-28 items-center justify-center rounded-xl border border-dashed border-hairline px-2 text-center text-xs text-ink-soft">
            {t("noLogo")}
          </span>
        )}
        <div className="min-w-0 text-sm">
          <p className="font-display text-base font-semibold text-night">{seller.name}</p>
          {lines.map((line) => (
            <p key={line} className="text-ink-soft">
              {line}
            </p>
          ))}
        </div>
      </div>
    </section>
  );
}
