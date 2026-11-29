"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { submitFormAction } from "@/app/(platform)/[locale]/formulaire/[token]/actions";
import { ui } from "@/components/ui/styles";
import type { FormField } from "@/db/schema";
import { useRouter } from "@/i18n/navigation";
import { SignatureInput, type SignatureHandle } from "./SignatureInput";

/** Questions du formulaire, accord, signature, envoi (puis l'état « rempli » s'affiche). */
export function FormFill({
  token,
  intro,
  fields,
  requireSignature,
  name,
}: {
  token: string;
  intro: string;
  fields: FormField[];
  requireSignature: boolean;
  name: string;
}) {
  const t = useTranslations("formFill");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const signature = useRef<SignatureHandle>(null);
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({});
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; field?: string } | null>(null);

  const set = (id: string, value: string | boolean) => {
    setAnswers((current) => ({ ...current, [id]: value }));
    if (error?.field === id) setError(null);
  };

  const submit = async () => {
    setError(null);
    const missing = fields.find(
      (field) =>
        field.required &&
        (field.type === "checkbox" ? answers[field.id] !== true : !String(answers[field.id] ?? "").trim()),
    );
    if (missing) {
      setError({ text: t("missing", { label: missing.label }), field: missing.id });
      document.getElementById(`field-${missing.id}`)?.focus();
      return;
    }
    if (!consent) {
      setError({ text: tErrors("form_consent_missing") });
      return;
    }
    const image = requireSignature ? await signature.current?.capture() : null;
    if (requireSignature && !image) {
      setError({ text: tErrors("form_signature_missing") });
      return;
    }
    setBusy(true);
    try {
      const result = await submitFormAction(token, { answers, signature: image ?? null, consent });
      if (!result.ok) {
        setError({ text: tErrors(result.error), field: result.field });
        setBusy(false);
        return;
      }
      router.refresh();
    } catch {
      setError({ text: t("networkError") });
      setBusy(false);
    }
  };

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {intro.trim() && <p className={`${ui.card} whitespace-pre-line text-night`}>{intro}</p>}
      {fields.length > 0 && (
        <section className={`${ui.card} space-y-5`} aria-label={t("questions")}>
          {fields.map((field) => {
            const id = `field-${field.id}`;
            const invalid = error?.field === field.id;
            const label = (
              <>
                {field.label}
                {field.required && <span className="text-danger-ink"> *</span>}
              </>
            );
            if (field.type === "checkbox")
              return (
                <label key={field.id} className="flex min-h-11 items-start gap-3 text-night">
                  <input
                    id={id}
                    type="checkbox"
                    checked={answers[field.id] === true}
                    onChange={(event) => set(field.id, event.target.checked)}
                    aria-invalid={invalid || undefined}
                    className="mt-1 size-5 shrink-0 accent-[var(--color-accent)]"
                  />
                  <span>{label}</span>
                </label>
              );
            if (field.type === "choice")
              return (
                <fieldset key={field.id} className="space-y-2">
                  <legend className={ui.label}>{label}</legend>
                  {(field.options ?? []).map((option, index) => (
                    <label key={option} className="flex min-h-11 items-center gap-3 text-night">
                      <input
                        id={index === 0 ? id : undefined}
                        type="radio"
                        name={field.id}
                        checked={answers[field.id] === option}
                        onChange={() => set(field.id, option)}
                        className="size-5 shrink-0 accent-[var(--color-accent)]"
                      />
                      {option}
                    </label>
                  ))}
                </fieldset>
              );
            return (
              <div key={field.id}>
                <label htmlFor={id} className={ui.label}>
                  {label}
                </label>
                {field.type === "textarea" ? (
                  <textarea
                    id={id}
                    rows={4}
                    maxLength={5000}
                    value={String(answers[field.id] ?? "")}
                    onChange={(event) => set(field.id, event.target.value)}
                    aria-invalid={invalid || undefined}
                    className={ui.input}
                  />
                ) : (
                  <input
                    id={id}
                    type={field.type === "date" ? "date" : "text"}
                    maxLength={300}
                    value={String(answers[field.id] ?? "")}
                    onChange={(event) => set(field.id, event.target.value)}
                    aria-invalid={invalid || undefined}
                    className={ui.input}
                  />
                )}
              </div>
            );
          })}
        </section>
      )}
      <section className={`${ui.card} space-y-4`} aria-labelledby="form-sign">
        <h2 id="form-sign" className="font-display text-[1.2rem] font-semibold text-night">
          {t(requireSignature ? "signTitle" : "confirmTitle")}
        </h2>
        <label className="flex items-start gap-3 text-night">
          <input
            type="checkbox"
            checked={consent}
            onChange={(event) => setConsent(event.target.checked)}
            className="mt-1 size-5 shrink-0 accent-[var(--color-accent)]"
          />
          <span>{t("consent")}</span>
        </label>
        {requireSignature && <SignatureInput ref={signature} name={name} />}
        {error && (
          <p role="alert" className={ui.error}>
            {error.text}
          </p>
        )}
        <button type="submit" disabled={busy} className={ui.primaryButton}>
          {busy ? t("sending") : t("submit")}
        </button>
        <p className="text-sm text-ink-soft">{t("privacy")}</p>
      </section>
    </form>
  );
}
