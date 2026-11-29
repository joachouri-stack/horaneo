"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ui } from "@/components/ui/styles";
import { responseFileName, safeFileName, saveBlob } from "./save-file";

/** Lien de partage avec mot de passe : vérifié par le serveur, puis le PDF (protégé) est téléchargé. */
export function SharePasswordForm({ url, title }: { url: string; title: string }) {
  const t = useTranslations("share");
  const tErrors = useTranslations("errors");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  const submit = async () => {
    setMessage(null);
    setBusy(true);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setMessage({
          tone: "error",
          text: body?.error ? tErrors(body.error as "invalid") : t("networkError"),
        });
        return;
      }
      saveBlob(await response.blob(), responseFileName(response, `${safeFileName(title)}.pdf`));
      setMessage({ tone: "success", text: t("done") });
    } catch {
      setMessage({ tone: "error", text: t("networkError") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className={`${ui.card} space-y-4`}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p className="text-night">{t("passwordIntro")}</p>
      <label className="block">
        <span className={ui.label}>{t("password")}</span>
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="off"
          required
          maxLength={100}
          className={ui.input}
        />
      </label>
      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={message.tone === "error" ? ui.error : ui.success}
        >
          {message.text}
        </p>
      )}
      <button type="submit" disabled={busy || !password} className={`${ui.primaryButton} sm:w-auto`}>
        {busy ? t("working") : t("submit")}
      </button>
      <p className="text-sm text-ink-soft">{t("passwordNote")}</p>
    </form>
  );
}
