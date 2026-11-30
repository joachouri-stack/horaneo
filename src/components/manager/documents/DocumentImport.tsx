"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { ui } from "@/components/ui/styles";
import { DOCUMENT_ACCEPT, DOCUMENT_MAX_BYTES } from "@/config/documents";
import { useSearchParams } from "next/navigation";
import { usePathname, useRouter } from "@/i18n/navigation";
import { importDocumentAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";

type Status = { name: string; state: "waiting" | "sending" | "done" | "error"; message?: string };

/**
 * Bouton « Importer » : plusieurs fichiers d'un coup (PDF ou photos, converties
 * en PDF), rangés dans le dossier ouvert. On peut aussi déposer des fichiers
 * n'importe où sur la page. L'avancement s'affiche dans un encadré en bas.
 */
export function DocumentImport({
  tenantId,
  categoryId,
  folderName,
  customerId,
  customerName,
  aiSort = false,
}: {
  tenantId: string;
  /** Drive rangé par l'IA (pack) : sans dossier ouvert, chaque document est classé tout seul. */
  aiSort?: boolean;
  /** Dossier ouvert dans la liste : les documents y sont rangés (vide : à classer plus tard). */
  categoryId: string;
  folderName?: string;
  /** Liste filtrée sur une cliente : documents rattachés à elle. */
  customerId?: string;
  customerName?: string;
}) {
  const t = useTranslations("manager.documents.import");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const input = useRef<HTMLInputElement>(null);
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
        const sortedInto =
          result.ok && result.data && "sortedInto" in result.data ? result.data.sortedInto : null;
        list[index] = result.ok
          ? {
              ...list[index],
              state: "done",
              message: sortedInto ? t("sortedInto", { folder: sortedInto }) : undefined,
            }
          : { ...list[index], state: "error", message: tErrors(result.error) };
      } catch {
        list[index] = { ...list[index], state: "error", message: t("networkError") };
      }
      setStatuses([...list]);
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    // Une recherche en cours cacherait les fichiers importés : on l'efface pour les montrer.
    if (params.get("q")) {
      const next = new URLSearchParams(params.toString());
      next.delete("q");
      next.delete("page");
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    } else router.refresh();
  };
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });

  // Fichiers déposés n'importe où sur la page.
  useEffect(() => {
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) setDragging(false);
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      void sendRef.current(Array.from(event.dataTransfer?.files ?? []));
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  const done = statuses.filter((status) => status.state === "done").length;
  const destination = customerName
    ? t("intoCustomer", { name: customerName })
    : folderName
      ? t("into", { folder: folderName })
      : aiSort
        ? t("intoAi")
        : t("intoNone");

  return (
    <>
      <label
        htmlFor="import-files"
        title={destination}
        className={`inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-5 text-[0.95rem] font-medium text-white shadow-[0_1px_2px_rgba(15,24,48,.08)] transition ${busy ? "opacity-60" : ""}`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
        </svg>
        {busy ? t("sending") : t("button")}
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

      {dragging && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-3 z-50 flex flex-col items-center justify-center gap-2 rounded-3xl border-4 border-dashed border-accent bg-white/90 text-center"
        >
          <p className="font-display text-xl font-semibold text-night">{t("dropHere")}</p>
          <p className="text-ink-soft">{destination}</p>
          <p className="text-sm text-ink-soft">{t("formats")}</p>
        </div>
      )}

      {statuses.length > 0 && (
        <div
          aria-live="polite"
          className={`${ui.card} fixed inset-x-3 bottom-24 z-40 space-y-2 !p-4 shadow-xl sm:left-auto sm:right-6 sm:w-96 lg:bottom-6`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-medium text-night">{t("progress", { done, total: statuses.length })}</p>
              <p className="text-sm text-ink-soft">{destination}</p>
            </div>
            {!busy && (
              <button
                type="button"
                onClick={() => setStatuses([])}
                className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-ink-soft underline"
              >
                {t("close")}
              </button>
            )}
          </div>
          <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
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
    </>
  );
}
