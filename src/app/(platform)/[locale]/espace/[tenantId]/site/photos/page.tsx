import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/translator";
import { GALLERY_ANCHOR } from "@/components/manager/site-editor/anchors";

/** Ancienne page, réunie dans « Mon site » : les liens déjà envoyés ouvrent le bon bloc. */
export default async function Moved({ params }: PageProps<"/[locale]/espace/[tenantId]/site/photos">) {
  const { locale, tenantId } = await params;
  redirect({ href: `/espace/${tenantId}/site#${GALLERY_ANCHOR}`, locale: resolveLocale(locale) });
}
