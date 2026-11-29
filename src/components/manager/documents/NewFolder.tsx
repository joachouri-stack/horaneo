"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { createCategoryAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { ui } from "@/components/ui/styles";
import { useRouter } from "@/i18n/navigation";

/** « + Nouveau dossier » directement dans la liste : un champ, « Créer », et le dossier apparaît. */
export function NewFolder({ tenantId, className }: { tenantId: string; className: string }) {
  const t = useTranslations("manager.documents.categories");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {t("newFolder")}
      </button>
    );

  const create = async () => {
    setError("");
    setBusy(true);
    try {
      const data = new FormData();
      data.set("tenantId", tenantId);
      data.set("name", name);
      const result = await createCategoryAction(null, data);
      if (!result.ok) setError(tErrors(result.error));
      else {
        setName("");
        setOpen(false);
        router.refresh();
      }
    } catch {
      setError(tErrors("invalid"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex w-full flex-wrap items-center gap-2 sm:w-auto"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <label htmlFor="new-folder" className="sr-only">
        {t("newFolderLabel")}
      </label>
      <input
        id="new-folder"
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={60}
        required
        autoFocus
        placeholder={t("newFolderLabel")}
        className={`${ui.input} min-w-0 flex-1 sm:w-56`}
      />
      <button
        type="submit"
        disabled={busy || !name.trim()}
        className="inline-flex min-h-12 items-center rounded-xl bg-accent px-5 font-medium text-white disabled:opacity-50"
      >
        {t("create")}
      </button>
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="min-h-11 px-2 text-sm font-medium text-ink-soft underline"
      >
        {t("cancel")}
      </button>
      {error && (
        <p role="alert" className="w-full text-sm font-medium text-danger-ink">
          {error}
        </p>
      )}
    </form>
  );
}
