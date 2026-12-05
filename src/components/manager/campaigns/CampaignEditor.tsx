"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { ActionForm } from "@/components/admin/ActionForm";
import { ui } from "@/components/ui/styles";
import { saveCampaignAction } from "@/app/(platform)/[locale]/espace/[tenantId]/actions";
import { TEXT_LIMITS } from "@/config/text-limits";
import type { AudienceCounts } from "@/modules/campaigns/recipients";

export type CampaignDraft = {
  id: string;
  subject: string;
  title: string;
  body: string;
  imageAssetId: string | null;
  buttonLabel: string;
  buttonUrl: string;
  offer: string;
  firstNameFallback: string;
  segment: "all" | "loyal" | "new" | "inactive" | "selected";
  inactiveMonths: number;
  /** Clientes cochées dans la liste Clients (groupe « selected »). */
  customerIds: string[];
  /** Parmi elles, celles qui recevront l'e-mail (joignables), à cet instant. */
  selectedCount: number;
};

export type CampaignChoices = {
  offers: { value: string; label: string }[];
  photos: { id: string; url: string; alt: string }[];
  /** Destinataires de chaque groupe, à cet instant (« Pas revenues » : pour chaque choix de mois). */
  audience: AudienceCounts;
  monthsChoices: readonly number[];
  defaultMonths: number;
};

const TOKEN = "{prénom}";

/** Insère {prénom} à l'endroit du curseur d'un champ, et y replace le curseur. */
function insertToken(
  field: HTMLInputElement | HTMLTextAreaElement | null,
  value: string,
  setValue: (next: string) => void,
) {
  const start = field?.selectionStart ?? value.length;
  const end = field?.selectionEnd ?? value.length;
  const next = `${value.slice(0, start)}${TOKEN}${value.slice(end)}`;
  setValue(next);
  requestAnimationFrame(() => {
    field?.focus();
    field?.setSelectionRange(start + TOKEN.length, start + TOKEN.length);
  });
}

/**
 * Écriture d'une campagne e-mail, pensée d'abord pour le téléphone : objet, titre, texte avec
 * le prénom de la cliente, une photo du site, une offre déjà créée ou un bouton libre, puis les
 * destinataires. L'aperçu et l'e-mail de test se font depuis le brouillon enregistré.
 */
export function CampaignEditor({
  tenantId,
  draft,
  choices,
}: {
  tenantId: string;
  draft: CampaignDraft | null;
  choices: CampaignChoices;
}) {
  const t = useTranslations("manager.campaigns.editor");
  const [subject, setSubject] = useState(draft?.subject ?? "");
  // Brouillon créé depuis la liste Clients : texte encore vide, on propose le début habituel.
  const [body, setBody] = useState(draft?.body || t("bodyDefault", { token: TOKEN }));
  const [offer, setOffer] = useState(draft?.offer ?? "");
  const [image, setImage] = useState(draft?.imageAssetId ?? "");
  const [segment, setSegment] = useState(draft?.segment ?? "all");
  const [months, setMonths] = useState(draft?.inactiveMonths ?? choices.defaultMonths);
  const countOf = (key: CampaignDraft["segment"]) =>
    key === "selected"
      ? (draft?.selectedCount ?? 0)
      : key === "inactive"
        ? (choices.audience.inactive[months] ?? 0)
        : choices.audience[key];
  // Clientes cochées dans la liste : ce choix d'abord, tant qu'il y en a.
  const selectedIds = draft?.customerIds ?? [];
  const segments = [
    ...(selectedIds.length > 0 ? (["selected"] as const) : []),
    ...(["all", "loyal", "new", "inactive"] as const),
  ];
  const total = countOf(segment);
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const tokenButton =
    "inline-flex min-h-11 items-center gap-1.5 rounded-full border border-hairline bg-white px-3.5 text-sm font-medium text-accent transition hover:border-accent-line";
  const step = "space-y-4 rounded-2xl border border-hairline bg-white p-4 sm:p-5";
  const stepTitle = "flex items-center gap-2.5 font-display text-[1.05rem] font-semibold text-night";
  const number =
    "flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent-strong";
  const choice =
    "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-hairline px-4 py-2 transition has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40";

  return (
    <ActionForm
      action={saveCampaignAction}
      submitLabel={t("save")}
      successMessage={t("saved")}
      stickySubmit
      stickyBottomClass="bottom-[calc(4rem+1px+env(safe-area-inset-bottom))] lg:bottom-0"
      className="space-y-4"
    >
      <input type="hidden" name="tenantId" value={tenantId} />
      {draft && <input type="hidden" name="id" value={draft.id} />}

      {/* 1. Objet */}
      <section className={step}>
        <h2 className={stepTitle}>
          <span className={number}>1</span>
          {t("subjectTitle")}
        </h2>
        <div>
          <label htmlFor="campaign-subject" className={ui.label}>
            {t("subject")}
          </label>
          <input
            ref={subjectRef}
            id="campaign-subject"
            name="subject"
            required
            maxLength={TEXT_LIMITS.campaignSubject}
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            placeholder={t("subjectPlaceholder", { token: TOKEN })}
            className={ui.input}
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              className={tokenButton}
              onClick={() => insertToken(subjectRef.current, subject, setSubject)}
            >
              + {t("insertFirstName")}
            </button>
            <span className="text-sm text-ink/70 tabular-nums">
              {subject.length} / {TEXT_LIMITS.campaignSubject}
            </span>
          </div>
        </div>
      </section>

      {/* 2. Contenu */}
      <section className={step}>
        <h2 className={stepTitle}>
          <span className={number}>2</span>
          {t("contentTitle")}
        </h2>
        <div>
          <label htmlFor="campaign-title" className={ui.label}>
            {t("title")}
          </label>
          <input
            id="campaign-title"
            name="title"
            maxLength={TEXT_LIMITS.campaignTitle}
            defaultValue={draft?.title}
            placeholder={t("titlePlaceholder")}
            className={ui.input}
          />
        </div>
        <div>
          <label htmlFor="campaign-body" className={ui.label}>
            {t("body")}
          </label>
          <textarea
            ref={bodyRef}
            id="campaign-body"
            name="body"
            required
            rows={8}
            maxLength={TEXT_LIMITS.campaignBody}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            className={ui.input}
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              className={tokenButton}
              onClick={() => insertToken(bodyRef.current, body, setBody)}
            >
              + {t("insertFirstName")}
            </button>
            <span className="text-sm text-ink/70 tabular-nums">
              {body.length} / {TEXT_LIMITS.campaignBody}
            </span>
          </div>
          <p className="mt-1 text-sm text-ink/70">{t("bodyHint", { token: TOKEN })}</p>
        </div>
        <div>
          <label htmlFor="campaign-fallback" className={ui.label}>
            {t("fallback")}
          </label>
          <input
            id="campaign-fallback"
            name="firstNameFallback"
            maxLength={40}
            defaultValue={draft?.firstNameFallback ?? ""}
            placeholder={t("fallbackPlaceholder")}
            className={ui.input}
          />
          <p className="mt-1 text-sm text-ink/70">{t("fallbackHint", { token: TOKEN })}</p>
        </div>

        {/* Photo du site */}
        <fieldset className="min-w-0">
          <legend className={ui.label}>{t("image")}</legend>
          <input type="hidden" name="imageAssetId" value={image} />
          {choices.photos.length === 0 ? (
            <p className="text-sm text-ink-soft">{t("noPhotos")}</p>
          ) : (
            <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-2">
              <button
                type="button"
                aria-pressed={image === ""}
                onClick={() => setImage("")}
                className={`flex size-24 shrink-0 snap-start items-center justify-center rounded-xl border-2 px-2 text-center text-sm font-medium transition ${image === "" ? "border-accent bg-accent-soft/40 text-accent-strong" : "border-hairline text-ink-soft"}`}
              >
                {t("noImage")}
              </button>
              {choices.photos.map((photo) => (
                <button
                  key={photo.id}
                  type="button"
                  aria-pressed={image === photo.id}
                  aria-label={photo.alt}
                  onClick={() => setImage(photo.id)}
                  className={`relative size-24 shrink-0 snap-start overflow-hidden rounded-xl border-2 transition ${image === photo.id ? "border-accent ring-2 ring-accent/30" : "border-transparent"}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- vignette d'une photo déjà publiée */}
                  <img src={photo.url} alt="" className="size-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </fieldset>
      </section>

      {/* 3. Offre et bouton */}
      <section className={step}>
        <h2 className={stepTitle}>
          <span className={number}>3</span>
          {t("offerTitle")}
        </h2>
        <div>
          <label htmlFor="campaign-offer" className={ui.label}>
            {t("offer")}
          </label>
          <select
            id="campaign-offer"
            name="offer"
            value={offer}
            onChange={(event) => setOffer(event.target.value)}
            className={ui.input}
          >
            <option value="">{t("offerNone")}</option>
            {choices.offers.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-sm text-ink/70">{t(offer ? "offerHint" : "offerEmptyHint")}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="campaign-button" className={ui.label}>
              {t("buttonLabel")}
            </label>
            <input
              id="campaign-button"
              name="buttonLabel"
              maxLength={40}
              defaultValue={draft?.buttonLabel}
              placeholder={offer ? t("buttonAuto") : t("buttonPlaceholder")}
              className={ui.input}
            />
          </div>
          {!offer && (
            <div>
              <label htmlFor="campaign-url" className={ui.label}>
                {t("buttonUrl")}
              </label>
              <input
                id="campaign-url"
                name="buttonUrl"
                type="url"
                inputMode="url"
                maxLength={500}
                defaultValue={draft?.buttonUrl}
                placeholder="https://"
                className={ui.input}
              />
            </div>
          )}
        </div>
      </section>

      {/* 4. Destinataires */}
      <section className={step}>
        <h2 className={stepTitle}>
          <span className={number}>4</span>
          {t("audienceTitle")}
        </h2>
        <p className="text-sm text-ink-soft">{t("audienceHint")}</p>
        <div className="space-y-2">
          {segments.map((key) => (
            <label key={key} className={choice}>
              <input
                type="radio"
                name="segment"
                value={key}
                checked={segment === key}
                onChange={() => setSegment(key)}
                className="h-5 w-5 accent-navy"
              />
              <span className="flex-1">
                {key === "selected"
                  ? t("segment.selected", { count: selectedIds.length })
                  : t(`segment.${key}`)}
              </span>
              <span className="shrink-0 text-sm text-ink-soft tabular-nums">
                {t("segmentCount", { count: countOf(key) })}
              </span>
            </label>
          ))}
        </div>
        {segment === "selected" &&
          selectedIds.map((id) => <input key={id} type="hidden" name="customerIds" value={id} />)}
        {segment === "selected" && selectedIds.length > countOf("selected") && (
          <p className="text-sm text-ink-soft">
            {t("selectedSkipped", { count: selectedIds.length - countOf("selected") })}
          </p>
        )}
        {segment === "inactive" && (
          <div className="max-w-xs">
            <label htmlFor="campaign-months" className={ui.label}>
              {t("inactiveMonths")}
            </label>
            <select
              id="campaign-months"
              name="inactiveMonths"
              value={months}
              onChange={(event) => setMonths(Number(event.target.value))}
              className={ui.input}
            >
              {choices.monthsChoices.map((value) => (
                <option key={value} value={value}>
                  {t("monthsOption", { count: value })}
                </option>
              ))}
            </select>
          </div>
        )}
        {/* Nombre exact à cet instant ; recalculé au moment de l'envoi. */}
        <p
          aria-live="polite"
          className={`rounded-xl px-4 py-3 font-medium ${total > 0 ? "bg-accent-soft/50 text-night" : "bg-[#fdf3e2] text-[#8a5212]"}`}
        >
          {total > 0 ? t("audienceTotal", { count: total }) : t("audienceEmpty")}
        </p>
      </section>
    </ActionForm>
  );
}
