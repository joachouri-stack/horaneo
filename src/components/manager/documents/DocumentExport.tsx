"use client";

import { zipSync } from "fflate";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { responseFileName, safeFileName, saveBlob } from "@/components/documents/save-file";
import { ui } from "@/components/ui/styles";
import { DOCUMENT_IMAGE_EXPORT_DPI, DOCUMENT_PASSWORD_MIN } from "@/config/documents";
import { openPdf } from "./pdfjs";

type Busy = null | "pdfa" | "protected" | "images";

/**
 * Exports d'un document : PDF/A (archivage), PDF protégé par un mot de passe,
 * et pages en images (PNG ou JPG ; plusieurs pages : un fichier ZIP).
 */
export function DocumentExport({
  title,
  viewUrl,
  fileUrl,
  canProtect,
  encrypted,
}: {
  title: string;
  /** Lien de lecture (images faites dans le navigateur). */
  viewUrl: string;
  /** Lien de téléchargement : copies converties par le serveur (POST). */
  fileUrl: string;
  /** Le pack comprend la protection par mot de passe. */
  canProtect: boolean;
  /** Le PDF est déjà protégé : conversions impossibles avant d'enlever la protection. */
  encrypted: boolean;
}) {
  const t = useTranslations("manager.documents.export");
  const tErrors = useTranslations("errors");
  const [busy, setBusy] = useState<Busy>(null);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [restrict, setRestrict] = useState(false);
  const [imageFormat, setImageFormat] = useState<"png" | "jpeg">("png");
  const [progress, setProgress] = useState("");

  const convert = async (format: "pdfa" | "protected") => {
    setMessage(null);
    if (format === "protected") {
      if (password.length < DOCUMENT_PASSWORD_MIN) {
        setMessage({ tone: "error", text: tErrors("document_password_invalid") });
        return;
      }
      if (password !== confirmation) {
        setMessage({ tone: "error", text: t("protect.mismatch") });
        return;
      }
    }
    setBusy(format);
    try {
      const response = await fetch(fileUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(format === "pdfa" ? { format } : { format, password, restrict }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setMessage({
          tone: "error",
          text: body?.error ? tErrors(body.error as "invalid") : t("networkError"),
        });
        return;
      }
      const suffix = format === "pdfa" ? " (PDF-A)" : "";
      saveBlob(await response.blob(), responseFileName(response, `${safeFileName(title)}${suffix}.pdf`));
      setMessage({ tone: "success", text: t(format === "pdfa" ? "pdfa.done" : "protect.done") });
      if (format === "protected") {
        setPassword("");
        setConfirmation("");
      }
    } catch {
      setMessage({ tone: "error", text: t("networkError") });
    } finally {
      setBusy(null);
    }
  };

  const exportImages = async () => {
    setMessage(null);
    setBusy("images");
    try {
      const pdf = await openPdf(viewUrl);
      const extension = imageFormat === "png" ? "png" : "jpg";
      const base = safeFileName(title);
      const files: Record<string, Uint8Array> = {};
      let single: Blob | null = null;
      for (let number = 1; number <= pdf.numPages; number += 1) {
        setProgress(t("images.progress", { page: number, total: pdf.numPages }));
        const page = await pdf.getPage(number);
        const viewport = page.getViewport({ scale: DOCUMENT_IMAGE_EXPORT_DPI / 72 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const context = canvas.getContext("2d")!;
        // Fond blanc : un JPG n'a pas de transparence.
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, `image/${imageFormat}`, 0.9),
        );
        if (!blob) throw new Error("image");
        if (pdf.numPages === 1) single = blob;
        else
          files[`${base} - ${t("images.page", { number: String(number).padStart(2, "0") })}.${extension}`] =
            new Uint8Array(await blob.arrayBuffer());
        page.cleanup();
      }
      if (single) saveBlob(single, `${base}.${extension}`);
      else {
        // Images déjà compressées : rangées telles quelles dans le ZIP.
        const zip = zipSync(files, { level: 0 });
        saveBlob(new Blob([new Uint8Array(zip)], { type: "application/zip" }), `${base}.zip`);
      }
      await pdf.destroy();
      setMessage({ tone: "success", text: t("images.done", { count: pdf.numPages }) });
    } catch {
      setMessage({ tone: "error", text: t(encrypted ? "images.protected" : "images.error") });
    } finally {
      setBusy(null);
      setProgress("");
    }
  };

  const card = `${ui.card} space-y-3`;
  const heading = "font-display text-[1.1rem] font-semibold text-night";

  return (
    <div className="space-y-4">
      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={message.tone === "error" ? ui.error : ui.success}
        >
          {message.text}
        </p>
      )}

      <section className={card} aria-labelledby="export-images">
        <h2 id="export-images" className={heading}>
          {t("images.title")}
        </h2>
        <p className="text-sm text-ink-soft">{t("images.intro")}</p>
        <div role="radiogroup" aria-label={t("images.format")} className="flex flex-wrap gap-2">
          {(["png", "jpeg"] as const).map((format) => (
            <button
              key={format}
              type="button"
              role="radio"
              aria-checked={imageFormat === format}
              onClick={() => setImageFormat(format)}
              className={`inline-flex min-h-11 items-center rounded-full border px-4 font-medium ${
                imageFormat === format
                  ? "border-accent bg-accent text-white"
                  : "border-hairline bg-white text-night"
              }`}
            >
              {t(`images.${format}`)}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={busy !== null || encrypted}
          onClick={() => void exportImages()}
          className={`${ui.secondaryButton} sm:w-auto`}
        >
          {busy === "images" ? progress || t("working") : t("images.button")}
        </button>
      </section>

      <section className={card} aria-labelledby="export-pdfa">
        <h2 id="export-pdfa" className={heading}>
          {t("pdfa.title")}
        </h2>
        <p className="text-sm text-ink-soft">{t("pdfa.intro")}</p>
        <button
          type="button"
          disabled={busy !== null || encrypted}
          onClick={() => void convert("pdfa")}
          className={`${ui.secondaryButton} sm:w-auto`}
        >
          {busy === "pdfa" ? t("working") : t("pdfa.button")}
        </button>
      </section>

      <section className={card} aria-labelledby="export-protect">
        <h2 id="export-protect" className={heading}>
          {t("protect.title")}
        </h2>
        <p className="text-sm text-ink-soft">{t("protect.intro")}</p>
        {!canProtect ? (
          <p className={ui.warning}>{t("protect.upgrade")}</p>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void convert("protected");
            }}
          >
            <div>
              <label htmlFor="protect-password" className={ui.label}>
                {t("protect.password")}
              </label>
              <input
                id="protect-password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                minLength={DOCUMENT_PASSWORD_MIN}
                maxLength={100}
                aria-describedby="protect-password-hint"
                className={ui.input}
              />
              <p id="protect-password-hint" className="mt-1 text-sm text-ink-soft">
                {t("protect.hint", { min: DOCUMENT_PASSWORD_MIN })}
              </p>
            </div>
            <label className="block">
              <span className={ui.label}>{t("protect.confirm")}</span>
              <input
                type="password"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="new-password"
                maxLength={100}
                className={ui.input}
              />
            </label>
            <label className="flex min-h-11 items-start gap-3 text-night">
              <input
                type="checkbox"
                checked={restrict}
                onChange={(event) => setRestrict(event.target.checked)}
                className="mt-1 size-5 accent-[var(--color-accent)]"
              />
              <span>{t("protect.restrict")}</span>
            </label>
            <button
              type="submit"
              disabled={busy !== null || encrypted}
              className={`${ui.primaryButton} sm:w-auto`}
            >
              {busy === "protected" ? t("working") : t("protect.button")}
            </button>
            <p className="text-sm text-ink-soft">{t("protect.warning")}</p>
          </form>
        )}
      </section>
    </div>
  );
}
