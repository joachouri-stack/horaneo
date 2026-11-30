"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  moveAppointmentAction,
  resizeAppointmentAction,
} from "@/app/(platform)/[locale]/espace/[tenantId]/actions";
import { useRouter } from "@/i18n/navigation";

/** Pas du déplacement (minutes) et seuils du geste. */
const SNAP_MINUTES = 15;
const MOUSE_THRESHOLD = 6;
const TOUCH_HOLD_MS = 350;
const TOUCH_TOLERANCE = 8;

type Drag = {
  /** Déplacer le rendez-vous, ou changer sa durée en tirant son bas. */
  mode: "move" | "resize";
  element: HTMLElement;
  id: string;
  name: string;
  staffId: string;
  date: string;
  startMinute: number;
  endMinute: number;
  /** Hauteur d'origine du bloc (rendue par la page), remise en cas d'annulation. */
  height: string;
  /** Écart entre le haut du bloc et le doigt / la souris (px). */
  grabOffset: number;
  origin: DOMRect;
  target: { date: string; staffId: string; staffName: string; minute: number } | null;
  /** Durée : nouvelle fin (minutes depuis minuit). */
  end: number | null;
};

const hhmm = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/**
 * Agenda : un rendez-vous se déplace en le faisant glisser (souris), ou par un appui long puis en
 * glissant (téléphone), vers une autre heure (par quart d'heure) ou la colonne d'un autre membre.
 * Une bulle montre la nouvelle heure ; au lâcher, confirmation puis enregistrement. Un simple clic
 * ouvre toujours le rendez-vous. Les blocs déplaçables portent data-drag-*, les colonnes
 * data-drop-* ; la page reste rendue côté serveur.
 */
export function AgendaDrag({
  tenantId,
  firstMinute,
  hourHeight,
  children,
}: {
  tenantId: string;
  /** Minute du haut de la frise (ex. 8 h = 480). */
  firstMinute: number;
  /** Hauteur d'une heure dans la frise (px). */
  hourHeight: number;
  children: ReactNode;
}) {
  const t = useTranslations("manager.agenda.drag");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const [bubble, setBubble] = useState<{ x: number; y: number; text: string } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  // Lus par les écouteurs du geste, qui ne sont posés qu'une fois (un nouvel écouteur au milieu du
  // geste oublierait qu'un déplacement vient d'avoir lieu).
  const savingRef = useRef(false);
  const suppressClick = useRef(false);

  useEffect(() => {
    const container = root.current;
    if (!container) return;
    let pending: {
      event: PointerEvent;
      element: HTMLElement;
      resize: boolean;
      timer: number | null;
    } | null = null;
    let drag: Drag | null = null;
    // Certains navigateurs de téléphone interrompent les « pointer events » pendant le geste
    // (pointercancel) : on suit alors le doigt avec les « touch events » jusqu'au lâcher.
    let followTouch = false;

    const columnAt = (x: number, y: number) => {
      const found = document
        .elementsFromPoint(x, y)
        .find((node) => node instanceof HTMLElement && node.dataset.dropDate);
      return found instanceof HTMLElement ? found : null;
    };

    const begin = (event: PointerEvent, element: HTMLElement, resize: boolean) => {
      const rect = element.getBoundingClientRect();
      drag = {
        mode: resize ? "resize" : "move",
        element,
        id: element.dataset.dragId!,
        name: element.dataset.dragName ?? "",
        staffId: element.dataset.dragStaff!,
        date: element.dataset.dragDate!,
        startMinute: Number(element.dataset.dragStart),
        endMinute: Number(element.dataset.dragEnd),
        height: element.style.height,
        grabOffset: event.clientY - rect.top,
        origin: rect,
        target: null,
        end: null,
      };
      element.style.zIndex = "40";
      element.style.opacity = "0.9";
      element.style.boxShadow = "0 14px 30px -12px rgba(15,24,48,.45)";
      element.style.transition = "none";
      document.body.style.userSelect = "none";
      move(event.clientX, event.clientY);
    };

    // Bas du rendez-vous tiré : nouvelle fin par quart d'heure, au moins un quart d'heure.
    const stretch = (y: number) => {
      if (!drag) return;
      const area = (drag.element.parentElement ?? drag.element).getBoundingClientRect();
      const raw = firstMinute + ((y - area.top) / hourHeight) * 60;
      const end = Math.max(
        drag.startMinute + SNAP_MINUTES,
        Math.min(24 * 60, Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES),
      );
      drag.end = end;
      drag.element.style.height = `${Math.max(((end - drag.startMinute) / 60) * hourHeight - 2, 16)}px`;
      const bottom = area.top + ((end - firstMinute) / 60) * hourHeight;
      setBubble({
        x: drag.origin.left + drag.origin.width / 2,
        y: bottom + 34,
        text: `${hhmm(drag.startMinute)} – ${hhmm(end)}`,
      });
    };

    const move = (x: number, y: number) => {
      if (!drag) return;
      if (drag.mode === "resize") return stretch(y);
      const column = columnAt(x, y);
      if (!column) return;
      const area = column.getBoundingClientRect();
      const raw = firstMinute + ((y - drag.grabOffset - area.top) / hourHeight) * 60;
      const minute = Math.max(
        0,
        Math.min(24 * 60 - SNAP_MINUTES, Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES),
      );
      const staffId = column.dataset.dropStaff || drag.staffId;
      drag.target = {
        date: column.dataset.dropDate!,
        staffId,
        staffName: column.dataset.dropStaffName ?? "",
        minute,
      };
      const top = area.top + ((minute - firstMinute) / 60) * hourHeight;
      drag.element.style.transform = `translate(${area.left - drag.origin.left + 2}px, ${top - drag.origin.top}px)`;
      setBubble({
        x: area.left + area.width / 2,
        y: top,
        text: drag.target.staffName
          ? t("bubbleWith", { time: hhmm(minute), name: drag.target.staffName })
          : hhmm(minute),
      });
    };

    const reset = () => {
      if (drag) {
        drag.element.style.transform = "";
        drag.element.style.height = drag.height;
        drag.element.style.zIndex = "";
        drag.element.style.opacity = "";
        drag.element.style.boxShadow = "";
        drag.element.style.transition = "";
      }
      document.body.style.userSelect = "";
      drag = null;
      followTouch = false;
      setBubble(null);
    };

    const saved = (current: Drag, text: string) => {
      setMessage({ ok: true, text });
      // Le bloc reste à sa nouvelle place le temps que l'agenda se recharge.
      current.element.dataset.moved = "1";
      current.element.style.zIndex = "";
      current.element.style.opacity = "";
      current.element.style.boxShadow = "";
      drag = null;
      followTouch = false;
      setBubble(null);
      document.body.style.userSelect = "";
      router.refresh();
    };

    const finishResize = async (current: Drag) => {
      const end = current.end;
      if (end === null || end === current.endMinute) return reset();
      const question = t("confirmResize", {
        name: current.name,
        start: hhmm(current.startMinute),
        end: hhmm(end),
      });
      if (!window.confirm(question)) return reset();
      savingRef.current = true;
      setSaving(true);
      const data = new FormData();
      data.set("tenantId", tenantId);
      data.set("id", current.id);
      data.set("durationMinutes", String(end - current.startMinute));
      const result = await resizeAppointmentAction(null, data);
      savingRef.current = false;
      setSaving(false);
      if (result.ok) saved(current, t("resized"));
      else {
        setMessage({ ok: false, text: tErrors(result.error) });
        reset();
      }
    };

    const finish = async () => {
      const current = drag;
      if (current?.mode === "resize") return finishResize(current);
      if (!current?.target) return reset();
      const { target } = current;
      const unchanged =
        target.date === current.date &&
        target.minute === current.startMinute &&
        target.staffId === current.staffId;
      if (unchanged) return reset();
      const question = target.staffName
        ? t("confirmWith", { name: current.name, time: hhmm(target.minute), staff: target.staffName })
        : t("confirm", { name: current.name, time: hhmm(target.minute) });
      if (!window.confirm(question)) return reset();
      savingRef.current = true;
      setSaving(true);
      const data = new FormData();
      data.set("tenantId", tenantId);
      data.set("id", current.id);
      data.set("staffId", target.staffId);
      data.set("date", target.date);
      data.set("time", hhmm(target.minute));
      const result = await moveAppointmentAction(null, data);
      savingRef.current = false;
      setSaving(false);
      if (result.ok) saved(current, t("done"));
      else {
        setMessage({ ok: false, text: tErrors(result.error) });
        reset();
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || savingRef.current) return;
      const element = (event.target as HTMLElement).closest<HTMLElement>("[data-drag-id]");
      if (!element || !container.contains(element)) return;
      setMessage(null);
      const resize = Boolean((event.target as HTMLElement).closest("[data-resize-handle]"));
      pending = {
        event,
        element,
        resize,
        timer:
          event.pointerType === "mouse"
            ? null
            : window.setTimeout(() => {
                if (!pending) return;
                begin(pending.event, pending.element, pending.resize);
                pending = null;
                navigator.vibrate?.(15);
              }, TOUCH_HOLD_MS),
      };
    };

    const onPointerMove = (event: PointerEvent) => {
      if (drag) {
        event.preventDefault();
        move(event.clientX, event.clientY);
        return;
      }
      if (!pending) return;
      const dx = event.clientX - pending.event.clientX;
      const dy = event.clientY - pending.event.clientY;
      const distance = Math.hypot(dx, dy);
      if (pending.event.pointerType === "mouse") {
        if (distance > MOUSE_THRESHOLD) {
          begin(pending.event, pending.element, pending.resize);
          pending = null;
          move(event.clientX, event.clientY);
        }
      } else if (distance > TOUCH_TOLERANCE) {
        // Le doigt bouge avant l'appui long : c'est un défilement, pas un déplacement.
        if (pending.timer) window.clearTimeout(pending.timer);
        pending = null;
      }
    };

    const drop = () => {
      suppressClick.current = true;
      // Le clic qui suit éventuellement le lâcher arrive tout de suite ; sinon, on l'oublie.
      window.setTimeout(() => (suppressClick.current = false), 400);
      void finish();
    };

    const onPointerUp = () => {
      if (pending?.timer) window.clearTimeout(pending.timer);
      pending = null;
      if (drag && !followTouch) drop();
    };

    const onPointerCancel = (event: PointerEvent) => {
      // Geste au doigt interrompu par le navigateur : le doigt est toujours là, on continue.
      if (drag && event.pointerType !== "mouse") {
        followTouch = true;
        return;
      }
      onPointerUp();
    };

    // Pendant un déplacement au doigt, la page ne défile pas.
    const onTouchMove = (event: TouchEvent) => {
      if (!drag) return;
      event.preventDefault();
      const touch = event.touches[0];
      if (followTouch && touch) move(touch.clientX, touch.clientY);
    };
    const onTouchEnd = () => {
      if (drag && followTouch) drop();
    };
    // Après un déplacement, le clic qui suit n'ouvre pas le rendez-vous.
    const onClick = (event: MouseEvent) => {
      if (suppressClick.current) {
        event.preventDefault();
        event.stopPropagation();
        suppressClick.current = false;
      }
    };
    const onContextMenu = (event: Event) => {
      if (drag || pending) event.preventDefault();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && drag) reset();
    };

    container.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd);
    window.addEventListener("touchcancel", onTouchEnd);
    container.addEventListener("click", onClick, true);
    container.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("keydown", onKey);
    return () => {
      container.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
      container.removeEventListener("click", onClick, true);
      container.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKey);
    };
  }, [tenantId, firstMinute, hourHeight, router, t, tErrors]);

  // Message de réussite effacé après quelques secondes (une erreur reste jusqu'au geste suivant).
  useEffect(() => {
    if (!message?.ok) return;
    const timer = window.setTimeout(() => setMessage(null), 4000);
    return () => window.clearTimeout(timer);
  }, [message]);

  // Agenda rechargé : le bloc déplacé est maintenant à sa vraie place, on retire son décalage.
  useEffect(() => {
    root.current?.querySelectorAll<HTMLElement>("[data-moved]").forEach((element) => {
      element.style.transform = "";
      delete element.dataset.moved;
    });
  }, [children]);

  return (
    <div ref={root} className="relative">
      {children}
      {bubble && (
        <span
          aria-hidden="true"
          className="pointer-events-none fixed z-50 -translate-x-1/2 whitespace-nowrap -translate-y-full rounded-full bg-navy px-3 py-1 text-sm font-semibold text-white tabular-nums shadow-lg"
          style={{ left: bubble.x, top: bubble.y - 6 }}
        >
          {bubble.text}
        </span>
      )}
      <p role="status" className="sr-only">
        {saving ? t("saving") : ""}
      </p>
      {/* Résultat toujours visible à l'écran, même si l'agenda est long. */}
      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md rounded-xl px-4 py-3 text-center text-[0.9375rem] font-medium shadow-[0_14px_30px_-12px_rgba(15,24,48,.45)] ${
            message.ok ? "bg-[#e8f6ef] text-success" : "bg-danger-soft text-danger"
          }`}
        >
          {message.text}
        </p>
      )}
      <p className="mt-2 text-sm text-ink/60">{t("hint")}</p>
    </div>
  );
}
