"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { moveDocumentAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";

const TYPE = "application/x-drive-document";

/**
 * Glisser-déposer du Drive : un document (carte `data-drive-doc`) se dépose sur un dossier
 * (`data-drive-folder`, « none » pour « Sans dossier ») pour y être rangé. Le dossier visé
 * s'illumine ; un message confirme le rangement. Les fichiers venus de l'ordinateur ne sont
 * pas concernés (ils passent par l'import).
 */
export function DriveDragDrop({ tenantId }: { tenantId: string }) {
  const t = useTranslations("manager.documents.drag");
  const router = useRouter();
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const ours = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes(TYPE);
    const folderOf = (event: DragEvent) =>
      (event.target as Element | null)?.closest<HTMLElement>("[data-drive-folder]") ?? null;
    let lit: HTMLElement | null = null;
    const light = (folder: HTMLElement | null) => {
      if (lit === folder) return;
      lit?.removeAttribute("data-drop-target");
      folder?.setAttribute("data-drop-target", "");
      lit = folder;
    };

    const start = (event: DragEvent) => {
      const card = (event.target as Element | null)?.closest<HTMLElement>("[data-drive-doc]");
      if (!card || !event.dataTransfer) return;
      event.dataTransfer.setData(TYPE, card.dataset.driveDoc!);
      event.dataTransfer.effectAllowed = "move";
      card.setAttribute("data-dragging", "");
    };
    const end = (event: DragEvent) => {
      (event.target as Element | null)?.closest("[data-drive-doc]")?.removeAttribute("data-dragging");
      light(null);
    };
    const over = (event: DragEvent) => {
      if (!ours(event)) return;
      const folder = folderOf(event);
      light(folder);
      if (!folder) return;
      event.preventDefault();
      event.dataTransfer!.dropEffect = "move";
    };
    const drop = (event: DragEvent) => {
      if (!ours(event)) return;
      const folder = folderOf(event);
      light(null);
      if (!folder) return;
      event.preventDefault();
      const documentId = event.dataTransfer!.getData(TYPE);
      const target = folder.dataset.driveFolder!;
      const name = folder.dataset.driveFolderName ?? "";
      void moveDocumentAction(tenantId, documentId, target === "none" ? null : target).then((result) => {
        clearTimeout(timer.current);
        setMessage(
          result.ok
            ? { text: t("moved", { folder: name }), error: false }
            : { text: t("moveFailed"), error: true },
        );
        timer.current = setTimeout(() => setMessage(null), 3500);
        if (result.ok) router.refresh();
      });
    };

    document.addEventListener("dragstart", start);
    document.addEventListener("dragend", end);
    document.addEventListener("dragover", over);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragstart", start);
      document.removeEventListener("dragend", end);
      document.removeEventListener("dragover", over);
      document.removeEventListener("drop", drop);
    };
  }, [tenantId, router, t]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <p
      role="status"
      aria-live="polite"
      className={`pointer-events-none fixed inset-x-0 bottom-24 z-50 mx-auto w-fit max-w-[90vw] rounded-full px-5 py-3 text-[0.95rem] font-medium text-white shadow-lg transition lg:bottom-8 ${
        message ? "opacity-100" : "opacity-0"
      } ${message?.error ? "bg-danger" : "bg-night"}`}
    >
      {message?.text}
    </p>
  );
}
