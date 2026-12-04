"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";
import { startCampaignForCustomersAction } from "@/app/(platform)/[locale]/espace/[tenantId]/actions";
import { Link } from "@/i18n/navigation";

export const CUSTOMER_SELECTION_FORM = "selection-clients";

/**
 * Liste Clients en mode « e-mail groupé » : les cases de la liste appartiennent à ce formulaire
 * (attribut `form`), la barre du bas compte les cochées et ouvre la campagne avec elles.
 */
export function CustomerSelectBar({
  tenantId,
  cancelHref,
  max,
}: {
  tenantId: string;
  cancelHref: string;
  max: number;
}) {
  const t = useTranslations("manager.customers.select");
  const tErrors = useTranslations();
  const [state, action, pending] = useActionState(startCampaignForCustomersAction, null);
  const [count, setCount] = useState(0);
  // Cases cochables (clients joignables par e-mail) ; null avant l'affichage.
  const [available, setAvailable] = useState<number | null>(null);

  const boxes = () =>
    Array.from(
      document.querySelectorAll<HTMLInputElement>(
        `input[type=checkbox][form="${CUSTOMER_SELECTION_FORM}"]:not(:disabled)`,
      ),
    );

  useEffect(() => {
    const update = () => {
      const all = boxes();
      setCount(all.filter((box) => box.checked).length);
      setAvailable(all.length);
    };
    update();
    document.addEventListener("change", update);
    return () => document.removeEventListener("change", update);
  }, []);

  const toggleAll = (checked: boolean) => {
    boxes()
      .slice(0, checked ? max : undefined)
      .forEach((box) => {
        box.checked = checked;
      });
    setCount(boxes().filter((box) => box.checked).length);
  };
  const allChecked = count > 0 && count === Math.min(boxes().length, max);

  return (
    <form
      id={CUSTOMER_SELECTION_FORM}
      action={action}
      className="sticky bottom-[calc(4rem+1px+env(safe-area-inset-bottom))] z-30 -mx-1 rounded-2xl border border-hairline bg-white/95 p-3 shadow-[0_8px_24px_rgba(15,24,48,.12)] backdrop-blur lg:bottom-4"
    >
      <input type="hidden" name="tenantId" value={tenantId} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p aria-live="polite" className="min-w-0 flex-1 font-medium text-night tabular-nums">
          {available === 0 ? t("noneReachable") : t("count", { count })}
        </p>
        {available !== 0 && (
          <button
            type="button"
            onClick={() => toggleAll(!allChecked)}
            className="inline-flex min-h-11 items-center rounded-full border border-hairline bg-white px-4 text-sm font-medium text-night transition hover:border-accent-line hover:text-accent"
          >
            {allChecked ? t("none") : t("all")}
          </button>
        )}
        <Link
          href={cancelHref}
          className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-ink-soft transition hover:text-night"
        >
          {t("cancel")}
        </Link>
        <button
          type="submit"
          disabled={count === 0 || pending}
          className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-brand px-5 font-medium text-white transition disabled:opacity-50 sm:w-auto"
        >
          {t("write")}
        </button>
      </div>
      {state && !state.ok && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {tErrors(`errors.${state.error}`)}
        </p>
      )}
    </form>
  );
}
