"use client";

import { MAX_UPLOAD_BYTES } from "@/config/uploads";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { ui } from "@/components/ui/styles";
import type { ActionResult } from "@/lib/actions/result";

const ASPECTS: Record<string, number> = {
  gallery: 4 / 3,
  cover: 16 / 9,
  staff: 1,
  service: 4 / 3,
};
/** Sans recadrage : envoyée telle quelle (ex. un logo, en entier et avec sa transparence). */
const UNCROPPED = new Set<string>(["other"]);
const KINDS = ["gallery", "cover", "staff", "service", "other"] as const;

type Props = {
  tenantId: string;
  action: (previous: ActionResult<unknown> | null, data: FormData) => Promise<ActionResult<unknown>>;
  /** Emplacement imposé (ex. la galerie, ou la grande photo de l'accueil) : la liste est masquée. */
  kind?: (typeof KINDS)[number];
  /** Texte du bouton de choix (par défaut « Choisir une photo »). */
  chooseLabel?: string;
  /** Message affiché après l'envoi (par défaut « Enregistré »). */
  doneLabel?: string;
};

/** Recadre la zone choisie dans une image (côté navigateur), au plus 2400 px de large. */
async function cropToBlob(source: string, area: Area): Promise<Blob> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = reject;
    element.src = source;
  });
  const scale = Math.min(1, 2400 / area.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(area.width * scale);
  canvas.height = Math.round(area.height * scale);
  const context = canvas.getContext("2d")!;
  // Fond blanc : une image transparente (logo PNG) ne devient pas noire en JPEG.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("crop"))), "image/jpeg", 0.92),
  );
}

/**
 * Ajout d'une photo par la gérante : choix de l'emplacement, recadrage au bon
 * format avec aperçu, puis envoi. Le serveur compresse et nettoie ensuite l'image.
 */
export function PhotoCropUpload({ tenantId, action, kind: fixedKind, chooseLabel, doneLabel }: Props) {
  const t = useTranslations("manager.photos");
  const tPhotos = useTranslations("admin.tenant.photos");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const [kind, setKind] = useState<(typeof KINDS)[number]>(fixedKind ?? "gallery");
  // Identifiants propres : plusieurs envois de photos peuvent être sur la même page.
  const uid = useId();
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [canCrop, setCanCrop] = useState(true);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area | null>(null);
  const [alt, setAlt] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState(false);

  function reset() {
    if (source) URL.revokeObjectURL(source);
    setFile(null);
    setSource(null);
    setZoom(1);
    setAlt("");
  }

  function choose(selected: File | undefined) {
    setMessage(null);
    if (!selected) return;
    if (selected.size > MAX_UPLOAD_BYTES) {
      setMessage({ ok: false, text: t("tooLarge") });
      return;
    }
    const url = URL.createObjectURL(selected);
    // Certains formats (HEIC) ne s'affichent pas dans tous les navigateurs : envoi sans recadrage.
    const probe = new Image();
    probe.onload = () => setCanCrop(true);
    probe.onerror = () => setCanCrop(false);
    probe.src = url;
    setFile(selected);
    setSource(url);
  }

  async function send() {
    if (!file || !source) return;
    setPending(true);
    const data = new FormData();
    data.set("tenantId", tenantId);
    data.set("kind", kind);
    data.set("alt", alt);
    data.set(
      "file",
      canCrop && area && !UNCROPPED.has(kind)
        ? new File([await cropToBlob(source, area)], "photo.jpg", { type: "image/jpeg" })
        : file,
    );
    const result = await action(null, data);
    setPending(false);
    if (result.ok) {
      reset();
      setMessage({ ok: true, text: doneLabel ?? tCommon("saved") });
    } else setMessage({ ok: false, text: tErrors(result.error) });
  }

  return (
    <div className="space-y-4">
      {!fixedKind && (
        <div>
          <label htmlFor={`${uid}-kind`} className={ui.label}>
            {tPhotos("kind")}
          </label>
          <select
            id={`${uid}-kind`}
            value={kind}
            onChange={(event) => setKind(event.target.value as (typeof KINDS)[number])}
            className={ui.input}
          >
            {KINDS.map((value) => (
              <option key={value} value={value}>
                {tPhotos(`kinds.${value}`)}
              </option>
            ))}
          </select>
        </div>
      )}

      {!source ? (
        <label className={`${ui.secondaryButton} cursor-pointer`}>
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(event) => choose(event.target.files?.[0])}
          />
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
            <circle cx="12" cy="13" r="3.5" />
          </svg>
          {chooseLabel ?? t("choose")}
        </label>
      ) : (
        <div className="space-y-3">
          {canCrop && UNCROPPED.has(kind) ? (
            <>
              <p className="text-sm text-ink/70">{t("asIs")}</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={source}
                alt=""
                className="max-h-48 w-auto rounded-[var(--radius-card)] border border-navy/10 bg-white object-contain p-2"
              />
            </>
          ) : canCrop ? (
            <>
              <p className={ui.label}>{t("crop")}</p>
              <div className="relative h-72 overflow-hidden rounded-[var(--radius-card)] bg-ink">
                <Cropper
                  image={source}
                  crop={crop}
                  zoom={zoom}
                  aspect={ASPECTS[kind]}
                  onCropChange={setCrop}
                  onZoomChange={setZoom}
                  onCropComplete={(_, pixels) => setArea(pixels)}
                />
              </div>
              <label className="flex items-center gap-3">
                <span className="text-sm font-semibold text-night">{t("zoom")}</span>
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={zoom}
                  onChange={(event) => setZoom(Number(event.target.value))}
                  className="flex-1 accent-navy"
                />
              </label>
            </>
          ) : (
            <p className="text-sm text-ink/70">{t("noCrop")}</p>
          )}
          {/* Tant que la photo n'est pas envoyée, rien n'est enregistré : on le dit, bouton juste dessous. */}
          <p role="status" className="rounded-xl bg-[#fdf3e2] px-3 py-2 text-sm font-medium text-[#8a5212]">
            {t("notSentYet")}
          </p>
          <div className="flex gap-3">
            <button type="button" onClick={send} disabled={pending} className={`${ui.primaryButton} flex-1`}>
              {pending ? t("sending") : t("send")}
            </button>
            <button type="button" onClick={reset} className={`${ui.secondaryButton} w-auto`}>
              {t("cancel")}
            </button>
          </div>
          <details className="text-sm">
            <summary className="inline-flex min-h-10 cursor-pointer items-center font-medium text-ink/70 underline">
              {t("addAlt")}
            </summary>
            <label htmlFor={`${uid}-alt`} className={`${ui.label} mt-2`}>
              {tPhotos("alt")}
            </label>
            <input
              id={`${uid}-alt`}
              value={alt}
              onChange={(event) => setAlt(event.target.value)}
              className={ui.input}
            />
          </details>
        </div>
      )}
      {message && (
        <p role={message.ok ? "status" : "alert"} className={message.ok ? ui.success : ui.error}>
          {message.text}
        </p>
      )}
    </div>
  );
}
