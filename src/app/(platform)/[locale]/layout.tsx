import type { Metadata, Viewport } from "next";
import { InstallCapture } from "@/components/install/InstallCapture";
import { notFound } from "next/navigation";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { env, publicAppUrl } from "@/config/env";
import { routing } from "@/i18n/routing";
import { shareTexts } from "@/lib/marketing/share";
import { platformClientMessages } from "@/i18n/client-messages";
import { resolveLocale } from "@/i18n/translator";
// Polices fournies avec le projet : la construction ne dépend pas du réseau.
import "@fontsource-variable/bricolage-grotesque/wght.css";
import "@fontsource-variable/outfit/wght.css";
import "@fontsource/comfortaa/latin-700.css";
import "@fontsource/comfortaa/cyrillic-700.css";
import "../../globals.css";

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

/**
 * Zoom à deux doigts toujours permis (personnes qui voient mal, Android compris). Le zoom
 * automatique de l'iPhone sur un champ est évité autrement : champs à 16 px au moins sur
 * écran tactile, et la page ne glisse jamais sur le côté (globals.css).
 */
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const locale = resolveLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "metadata" });
  const product = env().PRODUCT_NAME;
  // Lien partagé (WhatsApp, Facebook…) : la même accroche sur toutes les pages, même
  // « Commander » : site sur mesure, prix du pack d'entrée, essai gratuit.
  const share = await shareTexts(locale);
  return {
    metadataBase: new URL(publicAppUrl()),
    // Pages secondaires : « Mentions légales · Horaneo » (le nom du produit est ajouté).
    title: { default: t("title", { product }), template: `%s · ${product}` },
    description: t("description"),
    openGraph: { ...share, type: "website", siteName: product },
    twitter: { card: "summary_large_image", ...share },
  };
}

export default async function PlatformLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  // Textes envoyés au navigateur : seulement ceux de ses composants, hors espaces gérante et
  // admin (leurs layouts envoient les leurs) : les pages restent légères.
  const messages = platformClientMessages(await getMessages());

  return (
    <html lang={locale} className="antialiased">
      <body className="saas min-h-dvh">
        <InstallCapture />
        <NextIntlClientProvider messages={messages}>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
