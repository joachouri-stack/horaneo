"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ui } from "@/components/ui/styles";
import { pdfFileName } from "./ShareFileButton";

/**
 * Envoyer le PDF tel quel, en un geste : sur téléphone, le partage du
 * téléphone (WhatsApp, e-mail…) avec le fichier seul et son nom ; sinon, le
 * téléchargement, à joindre ensuite à un message.
 */
/** Le navigateur sait-il partager un fichier PDF (téléphone) ? */
function canShareFiles() {
  if (typeof navigator.canShare !== "function") return false;
  return navigator.canShare({
    files: [new File([new Uint8Array(1)], "document.pdf", { type: "application/pdf" })],
  });
}
const noSubscription = () => () => undefined;

export function SendPdf({ fileUrl, title }: { fileUrl: string; title: string }) {
  const t = useTranslations("manager.documents.export.send");
  const [file, setFile] = useState<File | null>(null);
  const canShare = useSyncExternalStore(noSubscription, canShareFiles, () => false);

  useEffect(() => {
    if (!canShare) return;
    let cancelled = false;
    void fetch(fileUrl, { credentials: "same-origin" })
      .then((response) => (response.ok ? response.blob() : null))
      .then((blob) => {
        if (blob && !cancelled) setFile(new File([blob], pdfFileName(title), { type: "application/pdf" }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canShare, fileUrl, title]);

  const icon = (path: string) => (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        {canShare && (
          <button
            type="button"
            disabled={!file}
            onClick={() => {
              // Le fichier seul : ni texte ni lien.
              if (file) navigator.share({ files: [file] }).catch(() => undefined);
            }}
            className={`${ui.primaryButton} sm:w-auto`}
          >
            {icon("M12 3v12M7 8l5-5 5 5M5 14v6h14v-6")}
            {file ? t("share") : t("preparing")}
          </button>
        )}
        <a
          href={fileUrl}
          className={canShare ? `${ui.secondaryButton} sm:w-auto` : `${ui.primaryButton} sm:w-auto`}
        >
          {icon("M12 3v12M7 10l5 5 5-5M5 20h14")}
          {t("download")}
        </a>
      </div>
      <p className="text-sm text-ink-soft">{canShare ? t("hintShare") : t("hintDownload")}</p>
    </div>
  );
}
