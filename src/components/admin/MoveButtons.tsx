"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import type { ActionResult } from "@/lib/admin/mutation";
import { ORDER_BUTTON, OrderIcon } from "@/components/ui/order";

type Action = (previous: ActionResult<unknown> | null, data: FormData) => Promise<ActionResult<unknown>>;

/**
 * Flèches « monter » / « descendre » d'un élément d'une liste : deux boutons côte à côte
 * à droite de la ligne (même style partout, voir ui/order), plutôt que des liens texte. Un message s'affiche seulement en cas d'erreur.
 */
export function MoveButtons({
  action,
  values,
  canUp,
  canDown,
  labels,
}: {
  action: Action;
  values: Record<string, string | undefined>;
  canUp: boolean;
  canDown: boolean;
  labels: { up: string; down: string };
}) {
  const t = useTranslations();
  const [state, formAction, pending] = useActionState(action, null);
  const button = (direction: "up" | "down", enabled: boolean) => (
    <button
      type="submit"
      name="direction"
      value={direction}
      disabled={!enabled || pending}
      aria-label={direction === "up" ? labels.up : labels.down}
      title={direction === "up" ? labels.up : labels.down}
      className={ORDER_BUTTON}
    >
      <OrderIcon direction={direction} />
    </button>
  );
  return (
    <form action={formAction} className="flex shrink-0 items-center gap-1.5 pt-3">
      {Object.entries(values).map(([key, value]) =>
        value === undefined ? null : <input key={key} type="hidden" name={key} value={value} />,
      )}
      {button("up", canUp)}
      {button("down", canDown)}
      {state && !state.ok && (
        <p role="alert" className="max-w-24 text-xs text-danger-ink">
          {t(`errors.${state.error}`)}
        </p>
      )}
    </form>
  );
}
