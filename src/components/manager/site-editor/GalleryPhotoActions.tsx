"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import type { ActionResult } from "@/lib/actions/result";
import { ORDER_BUTTON, OrderIcon, RemoveIcon } from "@/components/ui/order";

type Action = (previous: ActionResult<unknown> | null, data: FormData) => Promise<ActionResult<unknown>>;

/**
 * Sous une photo de la galerie : flèches pour l'avancer ou la reculer (même style que les autres
 * listes) et corbeille pour la retirer (récupérable quelques jours).
 */
export function GalleryPhotoActions({
  action,
  tenantId,
  photoId,
  canBack,
  canForward,
  labels,
}: {
  action: Action;
  tenantId: string;
  photoId: string;
  canBack: boolean;
  canForward: boolean;
  labels: { back: string; forward: string; remove: string };
}) {
  const t = useTranslations();
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="flex items-center gap-1.5">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="id" value={photoId} />
      <button
        type="submit"
        name="operation"
        value="up"
        disabled={!canBack || pending}
        aria-label={labels.back}
        title={labels.back}
        className={ORDER_BUTTON}
      >
        <OrderIcon direction="left" />
      </button>
      <button
        type="submit"
        name="operation"
        value="down"
        disabled={!canForward || pending}
        aria-label={labels.forward}
        title={labels.forward}
        className={ORDER_BUTTON}
      >
        <OrderIcon direction="right" />
      </button>
      <button
        type="submit"
        name="operation"
        value="retire"
        disabled={pending}
        aria-label={labels.remove}
        title={labels.remove}
        className={`${ORDER_BUTTON} ml-auto text-danger! hover:border-danger/40`}
      >
        <RemoveIcon />
      </button>
      {state && !state.ok && (
        <p role="alert" className="text-xs text-danger-ink">
          {t(`errors.${state.error}`)}
        </p>
      )}
    </form>
  );
}
