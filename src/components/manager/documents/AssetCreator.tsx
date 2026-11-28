"use client";

import "@fontsource/dancing-script/600.css";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { createAssetAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { ui } from "@/components/ui/styles";
import { useRouter } from "@/i18n/navigation";

type Mode = "draw" | "type" | "photo";
const INKS = ["#111111", "#1e3a8a"];

/** Image découpée au plus près du tracé (marges transparentes retirées). */
function trimmed(canvas: HTMLCanvasElement): HTMLCanvasElement | null {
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
  if (maxX < 0) return null;
  const pad = 8;
  const out = document.createElement("canvas");
  out.width = maxX - minX + pad * 2;
  out.height = maxY - minY + pad * 2;
  out
    .getContext("2d")!
    .drawImage(canvas, minX - pad, minY - pad, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/**
 * Création d'une signature (dessinée au doigt, tapée, ou photographiée) ou
 * d'un tampon (photo ou image ; le fond clair devient transparent).
 */
export function AssetCreator({ tenantId, kind }: { tenantId: string; kind: "signature" | "stamp" }) {
  const t = useTranslations("manager.documents.assets");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const pad = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<{ x: number; y: number } | null>(null);
  const [mode, setMode] = useState<Mode>(kind === "stamp" ? "photo" : "draw");
  const [ink, setInk] = useState(INKS[0]);
  const [name, setName] = useState("");
  const [typed, setTyped] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [removeBackground, setRemoveBackground] = useState(true);
  const [drawn, setDrawn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  // Zone de dessin à la taille de l'écran (net sur les écrans haute densité).
  useEffect(() => {
    const canvas = pad.current;
    if (mode !== "draw" || !canvas) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = canvas.clientWidth * ratio;
    canvas.height = canvas.clientHeight * ratio;
    const context = canvas.getContext("2d")!;
    context.scale(ratio, ratio);
    context.lineCap = "round";
    context.lineJoin = "round";
    setDrawn(false);
  }, [mode]);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const clear = () => {
    const canvas = pad.current;
    if (!canvas) return;
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
    setDrawn(false);
  };

  /** Image de la signature tapée, dans une écriture manuscrite. */
  const typedImage = async () => {
    await document.fonts.load('600 96px "Dancing Script"');
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d")!;
    context.font = '600 96px "Dancing Script", cursive';
    const width = Math.ceil(context.measureText(typed).width) + 40;
    canvas.width = Math.max(width, 80);
    canvas.height = 150;
    context.font = '600 96px "Dancing Script", cursive';
    context.fillStyle = ink;
    context.textBaseline = "middle";
    context.fillText(typed, 20, 75);
    return trimmed(canvas);
  };

  const save = async () => {
    setMessage(null);
    let blob: Blob | null = null;
    if (mode === "photo") blob = file;
    else {
      const canvas = mode === "draw" ? (pad.current ? trimmed(pad.current) : null) : await typedImage();
      if (canvas) blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    }
    if (!blob) {
      setMessage({ tone: "error", text: t("empty") });
      return;
    }
    const data = new FormData();
    data.set("tenantId", tenantId);
    data.set("kind", kind);
    data.set("name", name.trim() || (mode === "type" ? typed.trim() : "") || t(`defaultName.${kind}`));
    data.set("file", new File([blob], "image.png", { type: blob.type || "image/png" }));
    if (mode === "photo" && removeBackground) data.set("removeBackground", "on");
    setBusy(true);
    try {
      const result = await createAssetAction(null, data);
      if (!result.ok) setMessage({ tone: "error", text: tErrors(result.error) });
      else {
        setMessage({ tone: "success", text: t(`saved.${kind}`) });
        setName("");
        setTyped("");
        setFile(null);
        clear();
        router.refresh();
      }
    } catch {
      setMessage({ tone: "error", text: t("networkError") });
    } finally {
      setBusy(false);
    }
  };

  const chip =
    "inline-flex min-h-11 items-center justify-center rounded-full border px-4 text-[0.95rem] font-medium transition";
  const modes: Mode[] = kind === "stamp" ? ["photo"] : ["draw", "type", "photo"];

  return (
    <section className={`${ui.card} space-y-4`} aria-labelledby={`new-${kind}`}>
      <h2 id={`new-${kind}`} className="font-display text-[1.1rem] font-semibold text-night">
        {t(`new.${kind}`)}
      </h2>
      {modes.length > 1 && (
        <div role="tablist" aria-label={t("modes")} className="flex flex-wrap gap-2">
          {modes.map((key) => (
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
      )}
      {mode !== "photo" && (
        <div className="flex items-center gap-2">
          <span className="text-sm text-ink-soft">{t("ink")}</span>
          {INKS.map((color, index) => (
            <button
              key={color}
              type="button"
              aria-pressed={ink === color}
              aria-label={t(`inkColor.${index}` as "inkColor.0")}
              onClick={() => setInk(color)}
              className={`size-11 rounded-full border-4 ${ink === color ? "border-accent" : "border-white"}`}
              style={{ backgroundColor: color }}
            />
          ))}
        </div>
      )}
      {mode === "draw" && (
        <div className="space-y-2">
          <canvas
            ref={pad}
            aria-label={t("drawArea")}
            className="h-48 w-full touch-none rounded-xl border-2 border-dashed border-hairline bg-white"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              drawing.current = point(event);
            }}
            onPointerMove={(event) => {
              if (!drawing.current) return;
              const next = point(event);
              const context = event.currentTarget.getContext("2d")!;
              context.strokeStyle = ink;
              context.lineWidth = event.pointerType === "pen" ? 1.5 + event.pressure * 2.5 : 2.6;
              context.beginPath();
              context.moveTo(drawing.current.x, drawing.current.y);
              context.lineTo(next.x, next.y);
              context.stroke();
              drawing.current = next;
              setDrawn(true);
            }}
            onPointerUp={() => (drawing.current = null)}
            onPointerCancel={() => (drawing.current = null)}
          />
          <div className="flex justify-between text-sm">
            <span className="text-ink-soft">{t("drawHint")}</span>
            <button
              type="button"
              onClick={clear}
              disabled={!drawn}
              className="min-h-11 font-medium text-accent underline disabled:opacity-40"
            >
              {t("clear")}
            </button>
          </div>
        </div>
      )}
      {mode === "type" && (
        <div className="space-y-2">
          <label htmlFor={`typed-${kind}`} className={ui.label}>
            {t("typeLabel")}
          </label>
          <input
            id={`typed-${kind}`}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            maxLength={40}
            className={ui.input}
          />
          {typed && (
            <p
              aria-hidden="true"
              className="rounded-xl border border-hairline bg-white px-4 py-3 text-4xl"
              style={{ fontFamily: '"Dancing Script", cursive', fontWeight: 600, color: ink }}
            >
              {typed}
            </p>
          )}
        </div>
      )}
      {mode === "photo" && (
        <div className="space-y-3">
          <p className="text-sm text-ink-soft">{t(`photoHint.${kind}`)}</p>
          <input
            type="file"
            accept="image/*"
            aria-label={t("photoLabel")}
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className={ui.fileInput}
          />
          <label className="flex min-h-11 items-center gap-3 text-night">
            <input
              type="checkbox"
              checked={removeBackground}
              onChange={(event) => setRemoveBackground(event.target.checked)}
              className="size-5 accent-[var(--color-accent)]"
            />
            {t("removeBackground")}
          </label>
        </div>
      )}
      <div>
        <label htmlFor={`name-${kind}`} className={ui.label}>
          {t("name")}
        </label>
        <input
          id={`name-${kind}`}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t(`namePlaceholder.${kind}`)}
          maxLength={60}
          className={ui.input}
        />
      </div>
      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={message.tone === "error" ? ui.error : ui.success}
        >
          {message.text}
        </p>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => void save()}
        className={`${ui.primaryButton} sm:w-auto`}
      >
        {busy ? t("saving") : t(`save.${kind}`)}
      </button>
    </section>
  );
}
