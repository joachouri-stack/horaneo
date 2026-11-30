"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { moveDocumentAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { DRIVE_TOAST_EVENT } from "./drive-toast";

const TYPE = "application/x-drive-document";
/** Doigt : appui long avant de pouvoir glisser (sinon c'est un défilement). */
const TOUCH_HOLD_MS = 400;
const TOUCH_TOLERANCE = 8;

/**
 * Glisser-déposer du Drive : un document (carte `data-drive-doc`) se dépose sur un dossier
 * (`data-drive-folder`, « none » pour « Sans dossier ») pour y être rangé. Souris : glisser
 * directement ; doigt : appui long, puis glisser. Le dossier visé s'illumine ; un message
 * confirme le rangement. Les fichiers venus de l'ordinateur ne sont pas concernés (ils passent
 * par l'import). Affiche aussi les messages du Drive (`driveToast`).
 */
export function DriveDragDrop({ tenantId }: { tenantId: string }) {
  const t = useTranslations("manager.documents.drag");
  const router = useRouter();
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number; title: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const show = (text: string, error: boolean) => {
      clearTimeout(timer.current);
      setMessage({ text, error });
      timer.current = setTimeout(() => setMessage(null), 3500);
    };
    const onToast = (event: Event) => {
      const { text, error } = (event as CustomEvent<{ text: string; error: boolean }>).detail;
      show(text, error);
    };

    let lit: HTMLElement | null = null;
    const light = (folder: HTMLElement | null) => {
      if (lit === folder) return;
      lit?.removeAttribute("data-drop-target");
      folder?.setAttribute("data-drop-target", "");
      lit = folder;
    };
    const move = (documentId: string, folder: HTMLElement) => {
      const target = folder.dataset.driveFolder!;
      const name = folder.dataset.driveFolderName ?? "";
      void moveDocumentAction(tenantId, documentId, target === "none" ? null : target).then((result) => {
        show(result.ok ? t("moved", { folder: name }) : t("moveFailed"), !result.ok);
        if (result.ok) router.refresh();
      });
    };

    // ─── Souris (glisser-déposer du navigateur) ───
    const ours = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes(TYPE);
    const folderOf = (event: DragEvent) =>
      (event.target as Element | null)?.closest<HTMLElement>("[data-drive-folder]") ?? null;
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
      move(event.dataTransfer!.getData(TYPE), folder);
    };

    // ─── Doigt : appui long, puis glisser jusqu'au dossier ───
    let pending: { x: number; y: number; card: HTMLElement; hold: number } | null = null;
    let dragging: { card: HTMLElement } | null = null;
    let suppressClick = false;
    const folderAt = (x: number, y: number) =>
      (document
        .elementsFromPoint(x, y)
        .find((node) => node instanceof HTMLElement && node.dataset.driveFolder) as
        HTMLElement | undefined) ?? null;
    const stopTouch = () => {
      if (pending) window.clearTimeout(pending.hold);
      pending = null;
      dragging?.card.removeAttribute("data-dragging");
      dragging = null;
      light(null);
      setGhost(null);
    };
    const touchStart = (event: PointerEvent) => {
      if (event.pointerType === "mouse") return;
      const card = (event.target as Element | null)?.closest<HTMLElement>("[data-drive-doc]");
      if (!card) return;
      const { clientX: x, clientY: y } = event;
      pending = {
        x,
        y,
        card,
        hold: window.setTimeout(() => {
          if (!pending) return;
          dragging = { card: pending.card };
          pending = null;
          card.setAttribute("data-dragging", "");
          setGhost({ x, y, title: card.dataset.driveTitle ?? "" });
          navigator.vibrate?.(15);
        }, TOUCH_HOLD_MS),
      };
    };
    const touchMove = (event: PointerEvent) => {
      if (pending && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > TOUCH_TOLERANCE) {
        // Le doigt bouge avant l'appui long : c'est un défilement.
        window.clearTimeout(pending.hold);
        pending = null;
      }
      if (!dragging) return;
      setGhost((current) => current && { ...current, x: event.clientX, y: event.clientY });
      light(folderAt(event.clientX, event.clientY));
    };
    const touchEnd = (event: PointerEvent) => {
      if (dragging) {
        suppressClick = true;
        window.setTimeout(() => (suppressClick = false), 400);
        const folder = folderAt(event.clientX, event.clientY);
        const documentId = dragging.card.dataset.driveDoc!;
        stopTouch();
        if (folder) move(documentId, folder);
        return;
      }
      stopTouch();
    };
    // Pendant le glisser au doigt : pas de défilement, ni de menu du navigateur, ni d'ouverture.
    const noScroll = (event: TouchEvent) => {
      if (dragging) event.preventDefault();
    };
    const followTouch = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!dragging || !touch) return;
      setGhost((current) => current && { ...current, x: touch.clientX, y: touch.clientY });
      light(folderAt(touch.clientX, touch.clientY));
    };
    const touchFinish = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      if (dragging && touch) touchEnd({ clientX: touch.clientX, clientY: touch.clientY } as PointerEvent);
    };
    const noMenu = (event: Event) => {
      if (pending || dragging) event.preventDefault();
    };
    const noClick = (event: MouseEvent) => {
      if (!suppressClick) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClick = false;
    };

    window.addEventListener(DRIVE_TOAST_EVENT, onToast);
    document.addEventListener("dragstart", start);
    document.addEventListener("dragend", end);
    document.addEventListener("dragover", over);
    document.addEventListener("drop", drop);
    document.addEventListener("pointerdown", touchStart);
    document.addEventListener("pointermove", touchMove);
    document.addEventListener("pointerup", touchEnd);
    // Le navigateur peut interrompre le geste (pointercancel) : on suit alors le doigt autrement.
    document.addEventListener("touchmove", noScroll, { passive: false });
    document.addEventListener("touchmove", followTouch);
    document.addEventListener("touchend", touchFinish);
    document.addEventListener("contextmenu", noMenu);
    document.addEventListener("click", noClick, true);
    return () => {
      window.removeEventListener(DRIVE_TOAST_EVENT, onToast);
      document.removeEventListener("dragstart", start);
      document.removeEventListener("dragend", end);
      document.removeEventListener("dragover", over);
      document.removeEventListener("drop", drop);
      document.removeEventListener("pointerdown", touchStart);
      document.removeEventListener("pointermove", touchMove);
      document.removeEventListener("pointerup", touchEnd);
      document.removeEventListener("touchmove", noScroll);
      document.removeEventListener("touchmove", followTouch);
      document.removeEventListener("touchend", touchFinish);
      document.removeEventListener("contextmenu", noMenu);
      document.removeEventListener("click", noClick, true);
      stopTouch();
    };
  }, [tenantId, router, t]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <>
      {ghost && (
        <span
          aria-hidden="true"
          className="pointer-events-none fixed z-50 flex max-w-56 -translate-x-1/2 -translate-y-[130%] items-center gap-2 rounded-xl bg-night px-3 py-2 text-sm font-medium text-white shadow-xl"
          style={{ left: ghost.x, top: ghost.y }}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-4 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6" />
          </svg>
          <span className="truncate">{ghost.title}</span>
        </span>
      )}
      <p
        role="status"
        aria-live="polite"
        className={`pointer-events-none fixed inset-x-0 bottom-24 z-50 mx-auto w-fit max-w-[90vw] rounded-full px-5 py-3 text-[0.95rem] font-medium text-white shadow-lg transition lg:bottom-8 ${
          message ? "opacity-100" : "opacity-0"
        } ${message?.error ? "bg-danger" : "bg-night"}`}
      >
        {message?.text}
      </p>
    </>
  );
}
