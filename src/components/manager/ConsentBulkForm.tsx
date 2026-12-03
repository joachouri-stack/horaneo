"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ActionForm } from "@/components/admin/ActionForm";
import { bulkConsentAction } from "@/app/(platform)/[locale]/espace/[tenantId]/actions";

type Row = {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
};

/**
 * « Marquer comme ayant accepté les offres » : toutes les fiches proposées, ou celles cochées.
 * Une case de confirmation et un message avant l'envoi rappellent que la gérante doit pouvoir
 * prouver l'accord de chaque cliente.
 */
export function ConsentBulkForm({ tenantId, rows, total }: { tenantId: string; rows: Row[]; total: number }) {
  const t = useTranslations("manager.customers.consentBulk");
  const [scope, setScope] = useState<"all" | "selected">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const count = scope === "all" ? total : selected.size;
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const radio =
    "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-4 py-2 transition has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40";

  return (
    <ActionForm
      action={bulkConsentAction}
      submitLabel={t("submit", { count })}
      confirm={t("confirm", { count })}
      successMessage={t("done")}
      className="space-y-5"
    >
      <input type="hidden" name="tenantId" value={tenantId} />
      <fieldset className="space-y-2">
        <legend className="mb-2 font-semibold text-night">{t("scopeLegend")}</legend>
        <label className={`${radio} border-hairline`}>
          <input
            type="radio"
            name="scope"
            value="all"
            checked={scope === "all"}
            onChange={() => setScope("all")}
            className="h-5 w-5 accent-navy"
          />
          <span>{t("scopeAll", { count: total })}</span>
        </label>
        <label className={`${radio} border-hairline`}>
          <input
            type="radio"
            name="scope"
            value="selected"
            checked={scope === "selected"}
            onChange={() => setScope("selected")}
            className="h-5 w-5 accent-navy"
          />
          <span>{t("scopeSelected")}</span>
        </label>
      </fieldset>

      {scope === "selected" && (
        <div className="rounded-2xl border border-hairline">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-2">
            <span className="text-sm text-ink-soft">{t("selectedCount", { count: selected.size })}</span>
            <button
              type="button"
              onClick={() =>
                setSelected(selected.size === rows.length ? new Set() : new Set(rows.map((row) => row.id)))
              }
              className="min-h-11 px-1 text-sm font-medium text-accent underline underline-offset-4"
            >
              {selected.size === rows.length ? t("selectNone") : t("selectAll")}
            </button>
          </div>
          <ul className="max-h-[28rem] divide-y divide-hairline overflow-y-auto">
            {rows.map((row) => (
              <li key={row.id}>
                <label className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2">
                  <input
                    type="checkbox"
                    name="customerId"
                    value={row.id}
                    checked={selected.has(row.id)}
                    onChange={() => toggle(row.id)}
                    className="h-5 w-5 shrink-0 accent-navy"
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-night">
                      {[row.firstName, row.lastName].filter(Boolean).join(" ")}
                    </span>
                    <span className="block truncate text-sm text-ink-soft">{row.email ?? row.phone}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {total > rows.length && (
            <p className="border-t border-hairline px-4 py-2 text-sm text-ink-soft">
              {t("partial", { shown: rows.length, total })}
            </p>
          )}
        </div>
      )}

      <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-[#fdf3e2]/60 p-4 text-ink">
        <input
          type="checkbox"
          name="proof"
          required
          data-error-label={t("proofShort")}
          className="mt-0.5 h-6 w-6 shrink-0 accent-navy"
        />
        <span className="text-[0.95rem]">{t("proof")}</span>
      </label>
    </ActionForm>
  );
}
