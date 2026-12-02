"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { SelectField, TextField, ToggleField } from "@/components/admin/fields";

type DepositType = "percent" | "fixed";

/**
 * Acompte des réglages : le type et la valeur ne s'affichent que si l'acompte est
 * demandé (ils restent dans le formulaire, cachés, pour être enregistrés tels quels),
 * et le libellé de la valeur suit le type choisi.
 */
export function DepositFields({
  enabled,
  type,
  value,
  scope,
  oftenAbsent,
  currency,
  children,
}: {
  enabled: boolean;
  type: DepositType;
  value: string;
  /** À qui l'acompte est demandé : tous les clients ou seulement les clients souvent absents. */
  scope: "all" | "often_absent";
  /** Seuil affiché : « 2 absences ces 6 derniers mois ». */
  oftenAbsent: { count: number; months: number };
  currency: string;
  /** Messages sur le compte de paiement et la règle de remboursement. */
  children?: React.ReactNode;
}) {
  const t = useTranslations("manager.settings");
  const [on, setOn] = useState(enabled);
  const [kind, setKind] = useState<DepositType>(type);
  return (
    <div
      className="space-y-4"
      onChange={(event) => {
        const target = event.target as HTMLInputElement | HTMLSelectElement;
        if (target.name === "depositEnabled") setOn((target as HTMLInputElement).checked);
        if (target.name === "depositType") setKind(target.value as DepositType);
      }}
    >
      <ToggleField name="depositEnabled" label={t("depositEnabled")} defaultChecked={enabled} />
      <div className="space-y-4" hidden={!on}>
        {children}
        <fieldset className="space-y-2">
          <legend className="font-medium text-night">{t("depositScope")}</legend>
          {(["all", "often_absent"] as const).map((option) => (
            <label
              key={option}
              className="flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-hairline bg-white px-3.5 py-3 has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40"
            >
              <input
                type="radio"
                name="depositScope"
                value={option}
                defaultChecked={scope === option}
                className="mt-1 size-4 accent-[var(--color-accent)]"
              />
              <span>
                <span className="block font-medium text-night">{t(`depositScopes.${option}`)}</span>
                <span className="block text-sm text-ink-soft">
                  {t(`depositScopes.${option}Hint`, oftenAbsent)}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            name="depositType"
            label={t("depositType")}
            defaultValue={type}
            options={[
              { value: "percent", label: t("percent") },
              { value: "fixed", label: t("fixed") },
            ]}
          />
          <TextField
            name="depositValue"
            inputMode="decimal"
            label={kind === "percent" ? t("depositPercentLabel") : t("depositAmountLabel", { currency })}
            hint={kind === "percent" ? t("depositPercentHint") : t("depositAmountHint")}
            defaultValue={value}
          />
        </div>
      </div>
    </div>
  );
}
