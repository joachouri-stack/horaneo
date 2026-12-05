import type { Metadata } from "next";
import { AdminAssistant } from "@/components/admin/AdminAssistant";
import { AdminNav } from "@/components/admin/AdminNav";
import { chatModel } from "@/lib/ai/anthropic";
import { NextIntlClientProvider } from "next-intl";
import { NotificationSound } from "@/components/manager/NotificationSound";
import { spaceClientMessages } from "@/i18n/client-messages";
import { getMessages, getTranslations } from "next-intl/server";
import { resolveLocale } from "@/i18n/translator";
import { AppHeader } from "@/components/layout/AppHeader";
import { env, publicAppUrl } from "@/config/env";
import { diskUsage } from "@/lib/system/disk";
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
  // Disque du serveur presque plein : bandeau en haut de chaque page (administratrice vérifiée).
  const verified = await adminQuery(async () => true).catch(() => false);
  const disk = verified ? await diskUsage() : null;
  const diskFull = disk !== null && disk.percent >= env().DISK_ALERT_PERCENT;
  const t = await getTranslations("admin");
  return (
    // Textes des composants du navigateur seulement (pas tout le fichier) : pages et réponses légères.
    <NextIntlClientProvider messages={spaceClientMessages(await getMessages())}>
      <AppHeader wide />
      {/* Comme l'espace gérante : barre latérale sur ordinateur, barre en bas sur téléphone
          (place réservée en bas des pages pour qu'elle ne cache rien). */}
      <div className="min-h-dvh bg-mist-50 lg:flex">
        <AdminNav badges={{ todo: waiting }} siteUrl={publicAppUrl()} />
        <div className="min-w-0 flex-1 pb-24 lg:pb-0">
          {diskFull && (
            <p
              role="alert"
              className="mx-4 mt-4 rounded-2xl bg-danger px-4 py-3 text-sm font-medium text-white sm:mx-6"
            >
              {t("diskBanner", {
                percent: disk.percent,
                free: Math.round((disk.freeBytes / 1024 ** 3) * 10) / 10,
              })}
            </p>
          )}
          {children}
        </div>
      </div>
      {/* Assistant : administratrice vérifiée, et clé du fournisseur d'IA renseignée. */}
      {verified && chatModel() && <AdminAssistant />}
      <NotificationSound />
    </NextIntlClientProvider>
  );
}
