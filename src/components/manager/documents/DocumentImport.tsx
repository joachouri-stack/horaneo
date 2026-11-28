"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { ui } from "@/components/ui/styles";
import { DOCUMENT_ACCEPT, DOCUMENT_MAX_BYTES } from "@/config/documents";
import { useRouter } from "@/i18n/navigation";
import { importDocumentAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";

type Status = { name: string; state: "waiting" | "sending" | "done" | "error"; message?: string };

/**
 * Import de documents : plusieurs fichiers d'un coup (PDF ou photos, converties
 * en PDF), envoyés l'un après l'autre avec leur état. Catégorie et fiche
 * cliente choisies avant l'envoi s'appliquent à tous.
 */
export function DocumentImport({
  tenantId,
  categories,
  customerId,
  customerName,
}: {
  tenantId: string;
  categories: { id: string; name: string }[];
  /** Import depuis une fiche cliente : documents rattachés à elle. */
  customerId?: string;
  customerName?: string;
}) {
  const t = useTranslations("manager.documents.import");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [categoryId, setCategoryId] = useState("");
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  const send = async (files: File[]) => {
    if (files.length === 0 || busy) return;
    setBusy(true);
    const list: Status[] = files.map((file) => ({ name: file.name, state: "waiting" }));
    setStatuses([...list]);
    for (const [index, file] of files.entries()) {
      if (file.size > DOCUMENT_MAX_BYTES) {
        list[index] = { ...list[index], state: "error", message: tErrors("document_too_large") };
        setStatuses([...list]);
        continue;
      }
      list[index] = { ...list[index], state: "sending" };
      setStatuses([...list]);
      const data = new FormData();
      data.set("tenantId", tenantId);
      data.set("file", file);
      data.set("categoryId", categoryId);
      if (customerId) data.set("customerId", customerId);
      try {
        const result = await importDocumentAction(null, data);
        list[index] = result.ok
          ? { ...list[index], state: "done" }
          : { ...list[index], state: "error", message: tErrors(result.error) };
      } catch {
        list[index] = { ...list[index], state: "error", message: t("networkError") };
      }
      setStatuses([...list]);
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    router.refresh();
  };

  const done = statuses.filter((status) => status.state === "done").length;

  return (
    <section aria-labelledby="import-title" className={`${ui.card} space-y-4`}>
      <div>
        <h2 id="import-title" className="font-display text-[1.1rem] font-semibold text-night">
          {t("title")}
        </h2>
        <p className="mt-1 text-sm text-ink-soft">
          {customerName ? t("hintCustomer", { name: customerName }) : t("hint")}
        </p>
      </div>
      {categories.length > 0 && (
        <div>
          <label htmlFor="import-category" className={ui.label}>
            {t("category")}
          </label>
          <select
            id="import-category"
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
            className={ui.input}
          >
            <option value="">{t("noCategory")}</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <label
        htmlFor="import-files"
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void send(Array.from(event.dataTransfer.files));
        }}
        className={`flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition ${
          dragging ? "border-accent bg-accent-soft" : "border-hairline bg-mist-50 hover:border-accent-line"
        }`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-8 text-accent"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
        </svg>
        <span className="font-medium text-night">{busy ? t("sending") : t("choose")}</span>
        <span className="text-sm text-ink-soft">{t("formats")}</span>
        <input
          ref={input}
          id="import-files"
          type="file"
          multiple
          accept={DOCUMENT_ACCEPT}
          disabled={busy}
          className="sr-only"
          onChange={(event) => void send(Array.from(event.target.files ?? []))}
        />
      </label>
      {statuses.length > 0 && (
        <div aria-live="polite" className="space-y-2">
          <p className="text-sm font-medium text-night">{t("progress", { done, total: statuses.length })}</p>
          <ul className="space-y-1 text-sm">
            {statuses.map((status, index) => (
              <li
                key={`${status.name}-${index}`}
                className={`flex items-start justify-between gap-3 rounded-lg px-3 py-2 ${
                  status.state === "error"
                    ? "bg-danger-soft text-danger-ink"
                    : status.state === "done"
                      ? "bg-success-soft text-success-ink"
                      : "bg-mist-50 text-ink"
                }`}
              >
                <span className="min-w-0 truncate">{status.name}</span>
                <span className="shrink-0">{status.message ?? t(`state.${status.state}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
