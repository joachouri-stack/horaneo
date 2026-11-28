"use client";

import "@fontsource/dancing-script/600.css";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { declineDocumentAction, signDocumentAction } from "@/app/(platform)/[locale]/signer/[token]/actions";
import { ui } from "@/components/ui/styles";
import { useRouter } from "@/i18n/navigation";

/** Image PNG (base64) du tracé, sans les marges vides. */
function trimmedPng(canvas: HTMLCanvasElement): string | null {
  const context = canvas.getContext("2d")!;
  const { width, height } = canvas;
  const data = context.getImageData(0, 0, width, height).data;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1)
      if (data[(y * width + x) * 4 + 3] > 10) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
  if (maxX < 0 || (maxX - minX) * (maxY - minY) < 400) return null;
  const pad = 8;
  const out = document.createElement("canvas");
  out.width = maxX - minX + pad * 2;
  out.height = maxY - minY + pad * 2;
  out
    .getContext("2d")!
    .drawImage(canvas, minX - pad, minY - pad, out.width, out.height, 0, 0, out.width, out.height);
  const url = out.toDataURL("image/png");
  return url.slice(url.indexOf(",") + 1);
}

/**
 * Signature par la personne invitée : elle accepte de signer, puis signe au
 * doigt ou tape son nom ; elle peut aussi refuser (avec une raison).
 */
export function SignerPad({ token, name }: { token: string; name: string }) {
  const t = useTranslations("signer.pad");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const pad = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [mode, setMode] = useState<"drawn" | "typed">("drawn");
  const [typed, setTyped] = useState(name);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");

  useEffect(() => {
    const canvas = pad.current;
    if (mode !== "drawn" || !canvas) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = canvas.clientWidth * ratio;
    canvas.height = canvas.clientHeight * ratio;
    const context = canvas.getContext("2d")!;
    context.scale(ratio, ratio);
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = "#111111";
    context.lineWidth = 2.6;
  }, [mode]);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const typedPng = async () => {
    await document.fonts.load('600 96px "Dancing Script"');
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d")!;
    context.font = '600 96px "Dancing Script", cursive';
    canvas.width = Math.max(80, Math.ceil(context.measureText(typed).width) + 40);
    canvas.height = 150;
    context.font = '600 96px "Dancing Script", cursive';
    context.fillStyle = "#111111";
    context.textBaseline = "middle";
    context.fillText(typed.trim(), 20, 75);
    return trimmedPng(canvas);
  };

  const sign = async () => {
    setError("");
    if (!consent) {
      setError(t("consentMissing"));
      return;
    }
    const image = mode === "drawn" ? (pad.current ? trimmedPng(pad.current) : null) : await typedPng();
    if (!image) {
      setError(t("empty"));
      return;
    }
    setBusy(true);
    try {
      const result = await signDocumentAction(token, { image, method: mode, consent });
      if (!result.ok) {
        setError(tErrors(result.error));
        setBusy(false);
        return;
      }
      router.refresh();
    } catch {
      setError(t("networkError"));
      setBusy(false);
    }
  };

  const decline = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await declineDocumentAction(token, reason);
      if (!result.ok) setError(tErrors(result.error));
      else router.refresh();
    } catch {
      setError(t("networkError"));
    } finally {
      setBusy(false);
    }
  };

  const chip =
    "inline-flex min-h-11 items-center justify-center rounded-full border px-4 text-[0.95rem] font-medium";

  return (
    <section aria-labelledby="sign-title" className={`${ui.card} space-y-4`}>
      <h2 id="sign-title" className="font-display text-[1.2rem] font-semibold text-night">
        {t("title")}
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
      <div role="tablist" aria-label={t("modes")} className="flex flex-wrap gap-2">
        {(["drawn", "typed"] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={mode === key}
            onClick={() => setMode(key)}
            className={`${chip} ${mode === key ? "border-accent bg-accent text-white" : "border-hairline bg-white text-night"}`}
          >
            {t(`mode.${key}`)}
          </button>
        ))}
      </div>
      {mode === "drawn" ? (
        <div className="space-y-2">
          <canvas
            ref={pad}
            aria-label={t("drawArea")}
            className="h-44 w-full touch-none rounded-xl border-2 border-dashed border-hairline bg-white"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              last.current = point(event);
            }}
            onPointerMove={(event) => {
              if (!last.current) return;
              const next = point(event);
              const context = event.currentTarget.getContext("2d")!;
              context.beginPath();
              context.moveTo(last.current.x, last.current.y);
              context.lineTo(next.x, next.y);
              context.stroke();
              last.current = next;
            }}
            onPointerUp={() => (last.current = null)}
            onPointerCancel={() => (last.current = null)}
          />
          <button
            type="button"
            onClick={() => {
              const canvas = pad.current;
              canvas?.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
            }}
            className="min-h-11 text-sm font-medium text-accent underline"
          >
            {t("clear")}
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <label htmlFor="typed-name" className={ui.label}>
            {t("typeLabel")}
          </label>
          <input
            id="typed-name"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            maxLength={60}
            className={ui.input}
          />
          {typed.trim() && (
            <p
              aria-hidden="true"
              className="rounded-xl border border-hairline bg-white px-4 py-3 text-4xl text-night"
              style={{ fontFamily: '"Dancing Script", cursive', fontWeight: 600 }}
            >
              {typed}
            </p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className={ui.error}>
          {error}
        </p>
      )}
      <button type="button" disabled={busy} onClick={() => void sign()} className={ui.primaryButton}>
        {busy ? t("signing") : t("sign")}
      </button>
      <p className="text-sm text-ink-soft">{t("legal")}</p>
      <div className="border-t border-hairline pt-3">
        {declining ? (
          <div className="space-y-2">
            <label htmlFor="decline-reason" className={ui.label}>
              {t("declineReason")}
            </label>
            <textarea
              id="decline-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={500}
              rows={3}
              className={ui.input}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void decline()}
                className={`${ui.secondaryButton} sm:w-auto text-danger-ink`}
              >
                {t("declineConfirm")}
              </button>
              <button
                type="button"
                onClick={() => setDeclining(false)}
                className={`${ui.secondaryButton} sm:w-auto`}
              >
                {t("cancel")}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setDeclining(true)}
            className="min-h-11 text-sm font-medium text-ink-soft underline"
          >
            {t("decline")}
          </button>
        )}
      </div>
    </section>
  );
}
