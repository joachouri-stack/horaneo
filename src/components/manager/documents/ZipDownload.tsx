"use client";

import { zipSync } from "fflate";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { zipLinksAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { safeFileName, saveBlob } from "@/components/documents/save-file";

/**
 * Téléchargement groupé : les documents affichés (même recherche, même page)
 * sont téléchargés un par un par leurs liens signés, puis réunis dans un ZIP.
 */
export function ZipDownload({
  tenantId,
  filter,
  count,
  zipName,
}: {
  tenantId: string;
  filter: { q: string; category: string; sort: string; page: number; customerId?: string };
  count: number;
  zipName: string;
}) {
  const t = useTranslations("manager.documents.zip");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  const run = async () => {
    setMessage(null);
    setProgress({ done: 0, total: count });
    try {
      const links = await zipLinksAction(tenantId, filter);
      const files: Record<string, Uint8Array> = {};
      const used = new Set<string>();
      for (const [index, link] of links.entries()) {
        setProgress({ done: index, total: links.length });
        const response = await fetch(link.url, { credentials: "same-origin" });
        if (!response.ok) throw new Error(String(response.status));
        // Deux documents du même nom : numérotés.
        let name = `${safeFileName(link.title)}.pdf`;
        for (let copy = 2; used.has(name); copy += 1) name = `${safeFileName(link.title)} (${copy}).pdf`;
        used.add(name);
        files[name] = new Uint8Array(await response.arrayBuffer());
      }
      const zip = zipSync(files, { level: 6 });
      saveBlob(new Blob([new Uint8Array(zip)], { type: "application/zip" }), `${safeFileName(zipName)}.zip`);
      setMessage({ tone: "success", text: t("done") });
    } catch {
      setMessage({ tone: "error", text: t("error") });
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <button
        type="button"
        onClick={() => void run()}
        disabled={progress !== null}
        className="min-h-11 text-sm font-medium text-accent underline disabled:opacity-60"
      >
        {progress ? t("working", { done: progress.done, total: progress.total }) : t("button", { count })}
      </button>
      {message && (
        <span
          role={message.tone === "error" ? "alert" : "status"}
          className={`text-sm ${message.tone === "error" ? "text-danger-ink" : "text-success-ink"}`}
        >
          {message.text}
        </span>
      )}
    </div>
  );
}
