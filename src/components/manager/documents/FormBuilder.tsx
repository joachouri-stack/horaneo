"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { saveFormTemplateAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { ui } from "@/components/ui/styles";
import { FORM_MAX_FIELDS, FORM_MAX_OPTIONS } from "@/config/documents";
import type { FormField } from "@/db/schema";
import { useRouter } from "@/i18n/navigation";

type Draft = FormField & { key: string; optionsText: string };
const TYPES: FormField["type"][] = ["checkbox", "text", "textarea", "date", "choice"];

export type FormTemplateValue = {
  id: string | null;
  kind: "form" | "waiver";
  title: string;
  intro: string;
  fields: FormField[];
  requireSignature: boolean;
  serviceIds: string[];
  isActive: boolean;
};

/**
 * Éditeur d'un modèle : titre, texte, questions (ajouter, déplacer, retirer),
 * signature, prestations qui déclenchent l'envoi, actif ou non.
 */
export function FormBuilder({
  tenantId,
  value,
  services,
}: {
  tenantId: string;
  value: FormTemplateValue;
  services: { id: string; name: string }[];
}) {
  const t = useTranslations("manager.documents.forms.builder");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const counter = useRef(value.fields.length + 1);
  const [kind, setKind] = useState(value.kind);
  const [title, setTitle] = useState(value.title);
  const [intro, setIntro] = useState(value.intro);
  const [fields, setFields] = useState<Draft[]>(
    value.fields.map((field, index) => ({
      ...field,
      key: `f${index}`,
      optionsText: (field.options ?? []).join("\n"),
    })),
  );
  const [requireSignature, setRequireSignature] = useState(value.requireSignature);
  const [serviceIds, setServiceIds] = useState<string[]>(value.serviceIds);
  const [isActive, setIsActive] = useState(value.isActive);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  const update = (key: string, change: Partial<Draft>) =>
    setFields((list) => list.map((field) => (field.key === key ? { ...field, ...change } : field)));
  const move = (index: number, step: -1 | 1) =>
    setFields((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(index + step, 0, item);
      return next;
    });

  const save = async () => {
    setMessage(null);
    setBusy(true);
    try {
      const result = await saveFormTemplateAction(tenantId, {
        id: value.id,
        kind,
        title,
        intro,
        requireSignature,
        serviceIds,
        isActive,
        fields: fields.map((field) => ({
          id: field.id,
          type: field.type,
          label: field.label,
          required: field.required,
          options:
            field.type === "choice"
              ? field.optionsText
                  .split("\n")
                  .map((option) => option.trim())
                  .filter(Boolean)
                  .slice(0, FORM_MAX_OPTIONS)
              : [],
        })),
      });
      if (!result.ok) {
        setMessage({ tone: "error", text: tErrors(result.error) });
        return;
      }
      setMessage({ tone: "success", text: t("saved") });
      if (!value.id && result.data)
        router.replace(`/espace/${tenantId}/documents/formulaires/${result.data.id}`);
      else router.refresh();
    } catch {
      setMessage({ tone: "error", text: t("networkError") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <section className={`${ui.card} space-y-4`}>
        <fieldset className="space-y-2">
          <legend className={ui.label}>{t("kind")}</legend>
          {(["waiver", "form"] as const).map((option) => (
            <label key={option} className="flex min-h-11 items-start gap-3 text-night">
              <input
                type="radio"
                name="kind"
                checked={kind === option}
                onChange={() => setKind(option)}
                className="mt-1 size-5 shrink-0 accent-[var(--color-accent)]"
              />
              <span>
                <span className="block font-medium">{t(`kinds.${option}`)}</span>
                <span className="block text-sm text-ink-soft">{t(`kindHints.${option}`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <label className="block">
          <span className={ui.label}>{t("title")}</span>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={120}
            required
            placeholder={t("titlePlaceholder")}
            className={ui.input}
          />
        </label>
        <label className="block">
          <span className={ui.label}>{t("intro")}</span>
          <textarea
            value={intro}
            onChange={(event) => setIntro(event.target.value)}
            maxLength={5000}
            rows={6}
            placeholder={t("introPlaceholder")}
            className={ui.input}
          />
        </label>
      </section>

      <section className={`${ui.card} space-y-4`} aria-labelledby="builder-fields">
        <h2 id="builder-fields" className="font-display text-[1.1rem] font-semibold text-night">
          {t("fieldsTitle")}
        </h2>
        <p className={ui.warning}>{t("healthWarning")}</p>
        {fields.length === 0 && <p className="text-sm text-ink-soft">{t("noFields")}</p>}
        <ol className="space-y-4">
          {fields.map((field, index) => (
            <li key={field.key} className="space-y-3 rounded-xl border border-hairline p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-ink-soft">
                  {t("fieldNumber", { number: index + 1 })}
                </span>
                <span className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => move(index, -1)}
                    disabled={index === 0}
                    aria-label={t("moveUp")}
                    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-hairline bg-white disabled:opacity-40"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => move(index, 1)}
                    disabled={index === fields.length - 1}
                    aria-label={t("moveDown")}
                    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-hairline bg-white disabled:opacity-40"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    onClick={() => setFields((list) => list.filter((item) => item.key !== field.key))}
                    className="min-h-11 px-2 text-sm font-medium text-danger-ink underline"
                  >
                    {t("remove")}
                  </button>
                </span>
              </div>
              <label className="block">
                <span className={ui.label}>{t("type")}</span>
                <select
                  value={field.type}
                  onChange={(event) => update(field.key, { type: event.target.value as FormField["type"] })}
                  className={ui.input}
                >
                  {TYPES.map((type) => (
                    <option key={type} value={type}>
                      {t(`types.${type}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className={ui.label}>{t(field.type === "checkbox" ? "labelCheckbox" : "label")}</span>
                <textarea
                  value={field.label}
                  onChange={(event) => update(field.key, { label: event.target.value })}
                  maxLength={300}
                  rows={2}
                  required
                  className={ui.input}
                />
              </label>
              {field.type === "choice" && (
                <label className="block">
                  <span className={ui.label}>{t("options")}</span>
                  <textarea
                    value={field.optionsText}
                    onChange={(event) => update(field.key, { optionsText: event.target.value })}
                    rows={3}
                    placeholder={t("optionsPlaceholder")}
                    className={ui.input}
                  />
                </label>
              )}
              <label className="flex min-h-11 items-center gap-3 text-night">
                <input
                  type="checkbox"
                  checked={field.required}
                  onChange={(event) => update(field.key, { required: event.target.checked })}
                  className="size-5 accent-[var(--color-accent)]"
                />
                {t(field.type === "checkbox" ? "requiredCheckbox" : "required")}
              </label>
            </li>
          ))}
        </ol>
        {fields.length < FORM_MAX_FIELDS && (
          <button
            type="button"
            onClick={() => {
              counter.current += 1;
              const id = `q${Date.now().toString(36)}${counter.current}`;
              setFields((list) => [
                ...list,
                { key: id, id, type: "checkbox", label: "", required: false, optionsText: "" },
              ]);
            }}
            className={`${ui.secondaryButton} sm:w-auto`}
          >
            {t("addField")}
          </button>
        )}
        <div className="border-t border-hairline pt-3">
          <Switch checked={requireSignature} onChange={setRequireSignature} label={t("requireSignature")} />
        </div>
      </section>

      <section className={`${ui.card} space-y-3`} aria-labelledby="builder-services">
        <h2 id="builder-services" className="font-display text-[1.1rem] font-semibold text-night">
          {t("servicesTitle")}
        </h2>
        <p className="text-sm text-ink-soft">{t("servicesIntro")}</p>
        {services.length === 0 ? (
          <p className="text-sm text-ink-soft">{t("noServices")}</p>
        ) : (
          // Prestations en pastilles : on touche celles qui déclenchent l'envoi.
          <ul className="flex flex-wrap gap-2">
            {services.map((service) => (
              <li key={service.id}>
                <label className="cursor-pointer">
                  <input
                    type="checkbox"
                    checked={serviceIds.includes(service.id)}
                    onChange={(event) =>
                      setServiceIds((list) =>
                        event.target.checked ? [...list, service.id] : list.filter((id) => id !== service.id),
                      )
                    }
                    className="peer sr-only"
                  />
                  <span className="inline-flex min-h-11 items-center rounded-full border border-hairline bg-white px-4 text-[0.9375rem] text-night transition peer-checked:border-accent peer-checked:bg-accent peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2">
                    {service.name}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <div className="border-t border-hairline pt-3">
          <Switch checked={isActive} onChange={setIsActive} label={t("active")} />
        </div>
      </section>

      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={message.tone === "error" ? ui.error : ui.success}
        >
          {message.text}
        </p>
      )}
      <button type="submit" disabled={busy} className={`${ui.primaryButton} sm:w-auto`}>
        {busy ? t("saving") : t("save")}
      </button>
    </form>
  );
}

/** Interrupteur (même apparence que les réglages de l'espace). */
function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4 py-1 text-night">
      <span className="min-w-0">{label}</span>
      <span className="relative inline-flex shrink-0">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
        />
        <span
          aria-hidden="true"
          className="h-7 w-12 rounded-full bg-navy/20 transition peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-0.5 top-0.5 size-6 rounded-full bg-white shadow transition peer-checked:translate-x-5"
        />
      </span>
    </label>
  );
}
