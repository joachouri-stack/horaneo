"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

/**
 * Aperçu de l'e-mail tel que les clientes le recevront, sur téléphone ou sur ordinateur.
 * L'e-mail est affiché dans un cadre isolé (ni scripts, ni styles de l'espace).
 */
export function CampaignPreview({ html, subject, from }: { html: string; subject: string; from: string }) {
  const t = useTranslations("manager.campaigns.preview");
  const [device, setDevice] = useState<"phone" | "desktop">("phone");
  const tab = (active: boolean) =>
    `min-h-11 flex-1 rounded-lg px-4 text-sm font-medium transition ${active ? "bg-white text-night shadow-sm" : "text-ink-soft"}`;
  return (
    <div className="space-y-3">
      <div role="group" aria-label={t("device")} className="flex gap-1 rounded-xl bg-mist-50 p-1">
        <button
          type="button"
          aria-pressed={device === "phone"}
          onClick={() => setDevice("phone")}
          className={tab(device === "phone")}
        >
          {t("phone")}
        </button>
        <button
          type="button"
          aria-pressed={device === "desktop"}
          onClick={() => setDevice("desktop")}
          className={tab(device === "desktop")}
        >
          {t("desktop")}
        </button>
      </div>
      {/* En-tête de la boîte de réception : expéditeur et objet. */}
      <div className="rounded-xl border border-hairline bg-white px-4 py-3 text-sm">
        <p className="font-semibold text-night">{from}</p>
        <p className="truncate text-ink">{subject}</p>
      </div>
      <div className="overflow-hidden rounded-2xl border border-hairline bg-mist-50">
        <iframe
          title={t("frame")}
          srcDoc={html}
          sandbox=""
          className={`mx-auto block h-[42rem] bg-white transition-[width] ${device === "phone" ? "w-[375px] max-w-full" : "w-full"}`}
        />
      </div>
    </div>
  );
}
