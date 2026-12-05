"use client";

import { useEffect, useRef, useState } from "react";
import { centsToInput, formatMoney } from "@/lib/format";
import { TEXT_LIMITS } from "@/config/text-limits";
import { SelectField, TextArea, TextField, ToggleField, useFieldError } from "./fields";
import type { PackageLabel } from "./package-labels";

type Choice = {
  id: string;
  name: string;
  /** Catégorie, pour ranger la liste. */
  group: string | null;
  durationMinutes: number;
  priceCents: number;
};

/**
 * Champs d'un forfait : les prestations comprises (cases à cocher), avec le total « séparé »
 * (durée et prix) mis à jour à chaque case, puis le prix du forfait.
 */
export function PackageFields({
  idPrefix,
  choices,
  categories,
  currency,
  locale,
  value,
  labels,
}: {
  idPrefix: string;
  choices: Choice[];
  categories: { value: string; label: string }[];
  currency: string;
  locale: string;
  value?: {
    name: string;
    description: string;
    categoryId: string | null;
    serviceIds: string[];
    priceCents: number;
    isActive: boolean;
    isOnlineBookable: boolean;
  };
  /**
   * Textes, préparés côté serveur. `minutes` (« {count} min ») et `total` (« {count} prestations ·
   * {minutes} min… {price} ») gardent leurs marques, remplacées ici à chaque case cochée.
   */
  labels: Record<PackageLabel, string>;
}) {
  const t = (key: PackageLabel, values: Record<string, string | number> = {}) =>
    labels[key].replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all));
  const [selected, setSelected] = useState<string[]>(value?.serviceIds ?? []);
  const error = useFieldError("serviceIds", `${idPrefix}-services`);
  // Formulaire vidé après un ajout réussi : les cases cochées aussi.
  const ref = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const clear = () => setSelected(value?.serviceIds ?? []);
    form.addEventListener("reset", clear);
    return () => form.removeEventListener("reset", clear);
  }, [value?.serviceIds]);
  const picked = choices.filter((choice) => selected.includes(choice.id));
  const minutes = picked.reduce((sum, choice) => sum + choice.durationMinutes, 0);
  const separate = picked.reduce((sum, choice) => sum + choice.priceCents, 0);
  const groups = [...new Set(choices.map((choice) => choice.group))];
  const toggle = (id: string, on: boolean) =>
    setSelected((list) => (on ? [...list, id] : list.filter((item) => item !== id)));

  return (
    <div className="space-y-4">
      <TextField
        id={`${idPrefix}-name`}
        name="name"
        label={t("name")}
        placeholder={t("namePlaceholder")}
        defaultValue={value?.name}
        required
      />
      <fieldset ref={ref} id={`${idPrefix}-services`} {...error.attributes}>
        <legend className="font-semibold text-night">{t("services")}</legend>
        <p className="text-sm text-ink/70">{t("servicesHint")}</p>
        <div className="mt-2 max-h-80 space-y-3 overflow-y-auto rounded-xl border border-navy/10 px-4 py-2">
          {groups.map((group) => (
            <div key={group ?? "none"}>
              {group && (
                <p className="pt-1 text-xs font-semibold uppercase tracking-[0.06em] text-ink/60">{group}</p>
              )}
              {choices
                .filter((choice) => choice.group === group)
                .map((choice) => (
                  <label
                    key={choice.id}
                    className="flex min-h-12 cursor-pointer items-center gap-3 py-1 text-ink"
                  >
                    <input
                      type="checkbox"
                      name="serviceIds"
                      value={choice.id}
                      checked={selected.includes(choice.id)}
                      onChange={(event) => toggle(choice.id, event.target.checked)}
                      className="h-6 w-6 shrink-0 accent-navy"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block">{choice.name}</span>
                      <span className="block text-sm text-ink/70">
                        {t("minutes", { count: choice.durationMinutes })} ·{" "}
                        {formatMoney(choice.priceCents, currency, locale)}
                      </span>
                    </span>
                  </label>
                ))}
            </div>
          ))}
        </div>
        {error.message}
      </fieldset>
      {/* Total des prestations cochées : aide à choisir le prix du forfait. */}
      <p aria-live="polite" className="rounded-xl bg-accent-soft/60 px-4 py-3 text-[0.9375rem] text-night">
        {picked.length === 0
          ? t("noneSelected")
          : t("total", {
              count: picked.length,
              duration:
                minutes < 60
                  ? t("minutes", { count: minutes })
                  : t(minutes % 60 ? "hoursMinutes" : "hours", {
                      hours: Math.floor(minutes / 60),
                      minutes: String(minutes % 60).padStart(2, "0"),
                    }),
              price: formatMoney(separate, currency, locale),
            })}
      </p>
      <TextField
        id={`${idPrefix}-price`}
        name="price"
        inputMode="decimal"
        label={t("price")}
        hint={t("priceHint")}
        defaultValue={value ? centsToInput(value.priceCents) : ""}
        required
      />
      <TextArea
        id={`${idPrefix}-description`}
        name="description"
        label={t("description")}
        defaultValue={value?.description}
        maxLength={TEXT_LIMITS.serviceDescription}
        rows={3}
      />
      {categories.length > 0 && (
        <SelectField
          id={`${idPrefix}-category`}
          name="categoryId"
          label={t("category")}
          defaultValue={value?.categoryId ?? ""}
          options={[{ value: "", label: t("noCategory") }, ...categories]}
        />
      )}
      <div className="divide-y divide-navy/10 rounded-xl border border-navy/10 px-4">
        <ToggleField
          name="isActive"
          label={t("active")}
          hint={t("activeHint")}
          defaultChecked={value?.isActive ?? true}
        />
        <ToggleField
          name="isOnlineBookable"
          label={t("onlineBookable")}
          hint={t("onlineBookableHint")}
          defaultChecked={value?.isOnlineBookable ?? true}
        />
      </div>
    </div>
  );
}
