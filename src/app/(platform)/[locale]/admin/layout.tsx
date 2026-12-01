import type { Metadata } from "next";
import { AdminNav } from "@/components/admin/AdminNav";
import { NextIntlClientProvider } from "next-intl";
import { NotificationSound } from "@/components/manager/NotificationSound";
import { spaceClientMessages } from "@/i18n/client-messages";
import { getMessages, getTranslations } from "next-intl/server";
import { resolveLocale } from "@/i18n/translator";
import { AppHeader } from "@/components/layout/AppHeader";
import { publicAppUrl } from "@/config/env";
import { adminQuery } from "@/lib/admin/mutation";
import { countWaitingOrders } from "@/modules/orders/orders";
import { countNewRequests } from "@/modules/requests/update-requests";

export async function generateMetadata({ params }: LayoutProps<"/[locale]/admin">): Promise<Metadata> {
  const t = await getTranslations({ locale: resolveLocale((await params).locale), namespace: "admin" });
  // Titre de l'onglet de toutes les pages de l'admin : « Administration · Sirine ».
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

/** Espace admin : jamais référencé ; chaque page vérifie elle-même les droits. */
export default async function AdminLayout({ children }: LayoutProps<"/[locale]/admin">) {
  // Pastille « À traiter » (commandes et demandes de modification) : seulement pour une
  // administratrice déjà vérifiée.
  const waiting = await adminQuery(
    async (tx) => (await countWaitingOrders(tx)) + (await countNewRequests(tx)),
  ).catch(() => 0);
  return (
    // Textes des composants du navigateur seulement (pas tout le fichier) : pages et réponses légères.
    <NextIntlClientProvider messages={spaceClientMessages(await getMessages())}>
      <AppHeader wide />
      {/* Comme l'espace gérante : barre latérale sur ordinateur, barre en bas sur téléphone
          (place réservée en bas des pages pour qu'elle ne cache rien). */}
      <div className="min-h-dvh bg-mist-50 lg:flex">
        <AdminNav badges={{ todo: waiting }} siteUrl={publicAppUrl()} />
        <div className="min-w-0 flex-1 pb-24 lg:pb-0">{children}</div>
      </div>
      <NotificationSound />
    </NextIntlClientProvider>
  );
}
