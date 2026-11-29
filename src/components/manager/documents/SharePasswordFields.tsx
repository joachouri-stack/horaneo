"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ui } from "@/components/ui/styles";
import { DOCUMENT_PASSWORD_MIN } from "@/config/documents";

/**
 * Mot de passe d'un lien de partage : facultatif, caché derrière un bouton.
 * Les champs n'existent dans le formulaire qu'une fois ouverts (aucun mot de
 * passe rempli tout seul par le navigateur).
 */
export function SharePasswordFields() {
  const t = useTranslations("manager.documents.export.share");
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline"
      >
        {t("addPassword")}
      </button>
    );
  return (
    <div className="space-y-3 rounded-2xl border border-hairline bg-mist-50 p-3">
      <div>
        <label htmlFor="share-password" className={ui.label}>
          {t("password")}
        </label>
        <input
          id="share-password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={DOCUMENT_PASSWORD_MIN}
          maxLength={100}
          autoFocus
          aria-describedby="share-password-hint"
          className={ui.input}
        />
        <p id="share-password-hint" className="mt-1 text-sm text-ink-soft">
          {t("passwordHint", { min: DOCUMENT_PASSWORD_MIN })}
        </p>
      </div>
      <label className="flex min-h-11 items-start gap-3 text-night">
        <input
          type="checkbox"
          name="restrict"
          className="mt-1 size-5 shrink-0 accent-[var(--color-accent)]"
        />
        <span>{t("restrict")}</span>
      </label>
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="inline-flex min-h-11 items-center text-sm font-medium text-ink-soft underline"
      >
        {t("removePassword")}
      </button>
    </div>
  );
}
