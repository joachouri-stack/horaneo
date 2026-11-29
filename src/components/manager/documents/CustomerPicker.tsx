"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ui } from "@/components/ui/styles";
import { searchCustomersAction } from "@/app/(platform)/[locale]/espace/[tenantId]/actions";

type Found = {
  id: string;
  firstName: string;
  lastName: string | null;
  phone: string | null;
  email?: string | null;
};

/**
 * Choix d'une fiche cliente par recherche (nom, téléphone, e-mail) : le champ
 * caché `name` reçoit son identifiant, vide pour « aucune ».
 */
export function CustomerPicker({
  tenantId,
  name,
  initial,
  onChange,
}: {
  tenantId: string;
  name: string;
  initial: { id: string; label: string } | null;
  /** Fiche choisie (ou retirée) : pour reprendre son nom et son e-mail ailleurs. */
  onChange?: (customer: { id: string; name: string; email: string | null } | null) => void;
}) {
  const t = useTranslations("manager.documents.customer");
  const [selected, setSelected] = useState(initial);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[]>([]);

  useEffect(() => {
    if (query.trim().length < 2) return;
    const timer = setTimeout(
      () => void searchCustomersAction(tenantId, query).then((rows) => setFound(rows as Found[])),
      250,
    );
    return () => clearTimeout(timer);
  }, [tenantId, query]);

  return (
    <div>
      <input type="hidden" name={name} value={selected?.id ?? ""} />
      <p className={ui.label}>{t("label")}</p>
      {selected ? (
        <div className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-hairline bg-white px-4">
          <span className="min-w-0 truncate text-night">{selected.label}</span>
          <button
            type="button"
            onClick={() => {
              setSelected(null);
              onChange?.(null);
            }}
            className="min-h-11 shrink-0 text-sm font-medium text-accent underline"
          >
            {t("remove")}
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <label htmlFor={`${name}-search`} className="sr-only">
            {t("search")}
          </label>
          <input
            id={`${name}-search`}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("search")}
            className={ui.input}
            autoComplete="off"
          />
          {query.trim().length >= 2 && (
            <ul className="divide-y divide-hairline rounded-xl border border-hairline bg-white">
              {found.length === 0 ? (
                <li className="px-4 py-3 text-sm text-ink-soft">{t("none")}</li>
              ) : (
                found.map((row) => {
                  const label = [row.firstName, row.lastName].filter(Boolean).join(" ");
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelected({ id: row.id, label });
                          onChange?.({ id: row.id, name: label, email: row.email ?? null });
                          setQuery("");
                          setFound([]);
                        }}
                        className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-mist-50"
                      >
                        <span className="text-night">{label}</span>
                        {row.phone && <span className="text-sm text-ink-soft">{row.phone}</span>}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
