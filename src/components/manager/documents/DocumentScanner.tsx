"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { scanDocumentAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { ui } from "@/components/ui/styles";
import { DOCUMENT_MAX_BYTES, SCAN_MAX_PAGES, SCAN_PAGE_MAX_SIDE } from "@/config/documents";
import { useRouter } from "@/i18n/navigation";
import {
  applyFilter,
  detectDocumentQuad,
  rotateQuarter,
  warpPerspective,
  type Pixels,
  type Quad,
  type ScanFilter,
} from "@/lib/documents/scan";
import { suggestCategory } from "@/lib/documents/suggest";
import { CustomerPicker } from "./CustomerPicker";

type Page = { id: string; blob: Blob; url: string };
type Source = { pixels: Pixels; url: string };
type Category = { id: string; name: string; keywords: string[] };

/** Côté le plus long de la photo traitée (assez pour un texte net, léger pour un téléphone). */
const WORK_SIDE = 2400;
const FILTERS: ScanFilter[] = ["color", "gray", "bw"];

/** Photo lue (orientation du téléphone respectée) et réduite pour le traitement. */
async function readPhoto(file: File): Promise<Source> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, WORK_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const data = context.getImageData(0, 0, canvas.width, canvas.height);
  const url = await new Promise<string>((resolve) =>
    canvas.toBlob((blob) => resolve(URL.createObjectURL(blob!)), "image/jpeg", 0.8),
  );
  return { pixels: { data: data.data, width: data.width, height: data.height }, url };
}

/**
 * Scanner : photo de la feuille, coins repérés automatiquement (et ajustables
 * au doigt), page redressée, filtre, plusieurs pages ; puis lecture du texte
 * (dans le téléphone), catégorie proposée et enregistrement en un seul PDF.
 */
export function DocumentScanner({
  tenantId,
  categories,
  customer,
}: {
  tenantId: string;
  categories: Category[];
  customer: { id: string; label: string } | null;
}) {
  const t = useTranslations("manager.documents.scan");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const router = useRouter();
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);

  const [pages, setPages] = useState<Page[]>([]);
  const [source, setSource] = useState<Source | null>(null);
  const [quad, setQuad] = useState<Quad | null>(null);
  const [found, setFound] = useState(true);
  const [cropped, setCropped] = useState<Pixels | null>(null);
  const [filter, setFilter] = useState<ScanFilter>("color");
  const [turns, setTurns] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);
  const [step, setStep] = useState<"pages" | "corners" | "adjust" | "finish">("pages");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ocr, setOcr] = useState<{
    state: "idle" | "running" | "done" | "skipped";
    progress: number;
    text: string;
  }>({ state: "idle", progress: 0, text: "" });
  const [title, setTitle] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [suggested, setSuggested] = useState<string | null>(null);

  // Libère les images en mémoire en quittant la page.
  const pagesRef = useRef<Page[]>([]);
  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);
  useEffect(() => () => pagesRef.current.forEach((page) => URL.revokeObjectURL(page.url)), []);
  /** Lecture en cours (une lecture passée ou relancée n'écrit plus son résultat). */
  const ocrRun = useRef<{ id: number; stop?: () => Promise<unknown> }>({ id: 0 });

  // Aperçu de la page recadrée, tournée et filtrée.
  useEffect(() => {
    if (step !== "adjust" || !cropped || !preview.current) return;
    let pixels = cropped;
    for (let i = 0; i < turns % 4; i += 1) pixels = rotateQuarter(pixels);
    pixels = applyFilter(pixels, filter);
    const canvas = preview.current;
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    canvas
      .getContext("2d")!
      .putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  }, [step, cropped, turns, filter]);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      const photo = await readPhoto(file);
      const detected = detectDocumentQuad(photo.pixels);
      setSource(photo);
      setQuad(detected.quad);
      setFound(detected.found);
      setTurns(0);
      setStep("corners");
    } catch {
      setError(t("photoError"));
    } finally {
      setBusy(false);
      if (camera.current) camera.current.value = "";
      if (gallery.current) gallery.current.value = "";
    }
  };

  const crop = () => {
    if (!source || !quad) return;
    setBusy(true);
    // Laisse le temps d'afficher « Traitement… » avant le calcul.
    setTimeout(() => {
      setCropped(warpPerspective(source.pixels, quad, SCAN_PAGE_MAX_SIDE));
      setStep("adjust");
      setBusy(false);
    }, 20);
  };

  const keepPage = async () => {
    if (!preview.current) return;
    const blob = await new Promise<Blob | null>((resolve) =>
      preview.current!.toBlob(resolve, "image/jpeg", filter === "bw" ? 0.7 : 0.82),
    );
    if (!blob) return;
    setPages((list) => [...list, { id: crypto.randomUUID(), blob, url: URL.createObjectURL(blob) }]);
    if (source) URL.revokeObjectURL(source.url);
    setSource(null);
    setCropped(null);
    setQuad(null);
    setStep("pages");
  };

  const removePage = (id: string) =>
    setPages((list) => {
      const page = list.find((item) => item.id === id);
      if (page) URL.revokeObjectURL(page.url);
      return list.filter((item) => item.id !== id);
    });

  const movePage = (index: number, delta: number) =>
    setPages((list) => {
      const next = [...list];
      const [page] = next.splice(index, 1);
      next.splice(index + delta, 0, page);
      return next;
    });

  /** Lecture du texte dans le navigateur ; la photo n'est envoyée nulle part. */
  const finish = async () => {
    setStep("finish");
    if (!title)
      setTitle(
        t("defaultTitle", {
          date: new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date()),
        }),
      );
    if (ocr.state === "done") return;
    const run = { id: ocrRun.current.id + 1 } as { id: number; stop?: () => Promise<unknown> };
    ocrRun.current = run;
    const current = () => ocrRun.current === run;
    setOcr({ state: "running", progress: 0, text: "" });
    try {
      const { createWorker } = await import("tesseract.js");
      let done = 0;
      // Fichiers servis par Sirine (public/ocr, copiés au build) : aucun site extérieur.
      const worker = await createWorker("fra", 1, {
        workerPath: "/ocr/worker.min.js",
        corePath: "/ocr/core",
        langPath: "/ocr/lang",
        workerBlobURL: false,
        logger: (message) => {
          if (current() && message.status === "recognizing text")
            setOcr((state) => ({ ...state, progress: (done + message.progress) / pages.length }));
        },
      });
      run.stop = () => worker.terminate();
      const texts: string[] = [];
      for (const page of pages) {
        if (!current()) break;
        const result = await worker.recognize(page.blob);
        texts.push(result.data.text);
        done += 1;
      }
      await worker.terminate().catch(() => undefined);
      if (!current()) return;
      const text = texts.join("\n\n").trim();
      setOcr({ state: "done", progress: 1, text });
      const guess = suggestCategory(text, categories);
      setSuggested(guess);
      if (guess) setCategoryId((current) => current || guess);
    } catch {
      if (current()) setOcr({ state: "skipped", progress: 0, text: "" });
    }
  };

  const skipOcr = () => {
    void ocrRun.current.stop?.().catch(() => undefined);
    ocrRun.current = { id: ocrRun.current.id + 1 };
    setOcr({ state: "skipped", progress: 0, text: "" });
  };

  const save = async (data: FormData) => {
    setError("");
    const total = pages.reduce((sum, page) => sum + page.blob.size, 0);
    if (total > DOCUMENT_MAX_BYTES) {
      setError(tErrors("document_too_large"));
      return;
    }
    setBusy(true);
    data.set("tenantId", tenantId);
    data.set("ocrText", ocr.text);
    pages.forEach((page, index) =>
      data.append("page", new File([page.blob], `page-${index + 1}.jpg`, { type: "image/jpeg" })),
    );
    try {
      const result = await scanDocumentAction(null, data);
      if (!result.ok) {
        setError(tErrors(result.error));
        setBusy(false);
        return;
      }
      const created = result.data as { id: string };
      router.push(`/espace/${tenantId}/documents/${created.id}`);
    } catch {
      setError(t("networkError"));
      setBusy(false);
    }
  };

  const point = (event: React.PointerEvent) => {
    const box = frame.current!.getBoundingClientRect();
    const { width, height } = source!.pixels;
    return {
      x: Math.min(width, Math.max(0, ((event.clientX - box.left) / box.width) * width)),
      y: Math.min(height, Math.max(0, ((event.clientY - box.top) / box.height) * height)),
    };
  };

  const button =
    "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-[0.95rem] font-medium transition disabled:opacity-60";
  const primary = `${button} bg-accent text-white hover:bg-accent-strong`;
  const secondary = `${button} border border-hairline bg-white text-night hover:border-accent-line`;

  return (
    <div className="space-y-5">
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void choose(event.target.files?.[0])}
      />
      <input
        ref={gallery}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void choose(event.target.files?.[0])}
      />
      {error && (
        <p role="alert" className={ui.error}>
          {error}
        </p>
      )}

      {step === "pages" && (
        <section className={`${ui.card} space-y-4`}>
          <p className="text-ink-soft">
            {pages.length === 0 ? t("intro") : t("pagesCount", { count: pages.length })}
          </p>
          {pages.length > 0 && (
            <ol className="grid grid-cols-3 gap-3 sm:grid-cols-5">
              {pages.map((page, index) => (
                <li key={page.id} className="space-y-1">
                  {/* eslint-disable-next-line @next/next/no-img-element -- image locale (blob), jamais envoyée ailleurs */}
                  <img
                    src={page.url}
                    alt={t("pageAlt", { number: index + 1 })}
                    className="aspect-[3/4] w-full rounded-lg border border-hairline bg-white object-contain"
                  />
                  <div className="flex items-center justify-between gap-1 text-sm">
                    <span className="text-ink-soft">{index + 1}</span>
                    <span className="flex gap-1">
                      {index > 0 && (
                        <button
                          type="button"
                          onClick={() => movePage(index, -1)}
                          aria-label={t("moveEarlier", { number: index + 1 })}
                          className="min-h-11 min-w-11 rounded-lg hover:bg-mist-50"
                        >
                          ←
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removePage(page.id)}
                        aria-label={t("removePage", { number: index + 1 })}
                        className="min-h-11 min-w-11 rounded-lg text-danger-ink hover:bg-danger-soft"
                      >
                        ×
                      </button>
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          )}
          {pages.length < SCAN_MAX_PAGES ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                disabled={busy}
                onClick={() => camera.current?.click()}
                className={primary}
              >
                {busy ? t("processing") : pages.length === 0 ? t("takePhoto") : t("addPage")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => gallery.current?.click()}
                className={secondary}
              >
                {t("fromGallery")}
              </button>
            </div>
          ) : (
            <p className={ui.warning}>{t("maxPages", { max: SCAN_MAX_PAGES })}</p>
          )}
          {pages.length > 0 && (
            <button type="button" onClick={() => void finish()} className={`${primary} w-full`}>
              {t("finish", { count: pages.length })}
            </button>
          )}
        </section>
      )}

      {step === "corners" && source && quad && (
        <section className={`${ui.card} space-y-4`}>
          <p className="text-ink-soft">{found ? t("cornersFound") : t("cornersManual")}</p>
          <div
            ref={frame}
            className="relative mx-auto w-full max-w-xl touch-none select-none"
            style={{ aspectRatio: `${source.pixels.width} / ${source.pixels.height}` }}
            onPointerMove={(event) => {
              if (dragging === null) return;
              const next = [...quad] as Quad;
              next[dragging] = point(event);
              setQuad(next);
            }}
            onPointerUp={() => setDragging(null)}
            onPointerCancel={() => setDragging(null)}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- photo locale (blob) */}
            <img
              src={source.url}
              alt={t("photoAlt")}
              className="absolute inset-0 h-full w-full rounded-lg"
              draggable={false}
            />
            <svg
              viewBox={`0 0 ${source.pixels.width} ${source.pixels.height}`}
              className="absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              <polygon
                points={quad.map((p) => `${p.x},${p.y}`).join(" ")}
                fill="rgba(79,70,229,.15)"
                stroke="#4f46e5"
                strokeWidth={Math.max(source.pixels.width, source.pixels.height) / 300}
              />
            </svg>
            {quad.map((corner, index) => (
              <button
                key={index}
                type="button"
                aria-label={t(`corner.${index}` as "corner.0")}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setDragging(index);
                }}
                onPointerMove={(event) => {
                  if (dragging !== index) return;
                  const next = [...quad] as Quad;
                  next[index] = point(event);
                  setQuad(next);
                }}
                onPointerUp={() => setDragging(null)}
                className="absolute size-11 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-[3px] border-white bg-accent/80 shadow-lg"
                style={{
                  left: `${(corner.x / source.pixels.width) * 100}%`,
                  top: `${(corner.y / source.pixels.height) * 100}%`,
                }}
              />
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" disabled={busy} onClick={crop} className={primary}>
              {busy ? t("processing") : t("crop")}
            </button>
            <button
              type="button"
              onClick={() => {
                setSource(null);
                setStep("pages");
              }}
              className={secondary}
            >
              {t("retake")}
            </button>
          </div>
        </section>
      )}

      {step === "adjust" && cropped && (
        <section className={`${ui.card} space-y-4`}>
          <canvas
            ref={preview}
            aria-label={t("previewAlt")}
            className="mx-auto max-h-[65vh] w-auto max-w-full rounded-lg border border-hairline bg-white"
          />
          <fieldset>
            <legend className={ui.label}>{t("filterLabel")}</legend>
            <div className="flex flex-wrap gap-2">
              {FILTERS.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                  className={`inline-flex min-h-11 items-center rounded-full border px-4 text-[0.95rem] font-medium ${
                    filter === key
                      ? "border-accent bg-accent text-white"
                      : "border-hairline bg-white text-night"
                  }`}
                >
                  {t(`filter.${key}`)}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setTurns((value) => value + 1)}
                className="inline-flex min-h-11 items-center rounded-full border border-hairline bg-white px-4 text-[0.95rem] font-medium text-night"
              >
                {t("rotate")}
              </button>
            </div>
          </fieldset>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" onClick={() => void keepPage()} className={primary}>
              {t("keepPage")}
            </button>
            <button type="button" onClick={() => setStep("corners")} className={secondary}>
              {t("backToCorners")}
            </button>
          </div>
        </section>
      )}

      {step === "finish" && (
        <form action={(data) => void save(data)} className={`${ui.card} space-y-4`}>
          <div aria-live="polite">
            {ocr.state === "running" && (
              <div className="space-y-2">
                <p className="text-ink-soft">{t("ocrRunning")}</p>
                <div className="h-2 overflow-hidden rounded-full bg-mist-50">
                  <div
                    className="h-full bg-accent transition-all"
                    style={{ width: `${Math.round(ocr.progress * 100)}%` }}
                  />
                </div>
                <button
                  type="button"
                  onClick={skipOcr}
                  className="min-h-11 text-sm font-medium text-accent underline"
                >
                  {t("ocrSkip")}
                </button>
              </div>
            )}
            {ocr.state === "done" && <p className={ui.success}>{ocr.text ? t("ocrDone") : t("ocrEmpty")}</p>}
            {ocr.state === "skipped" && <p className="text-sm text-ink-soft">{t("ocrSkipped")}</p>}
          </div>
          <div>
            <label htmlFor="scan-title" className={ui.label}>
              {t("title")}
            </label>
            <input
              id="scan-title"
              name="title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={200}
              required
              className={ui.input}
            />
          </div>
          <div>
            <label htmlFor="scan-category" className={ui.label}>
              {t("category")}
            </label>
            <select
              id="scan-category"
              name="categoryId"
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
              className={ui.input}
            >
              <option value="">{t("noCategory")}</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.id === suggested ? t("suggested", { name: category.name }) : category.name}
                </option>
              ))}
            </select>
          </div>
          <CustomerPicker tenantId={tenantId} name="customerId" initial={customer} />
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="submit" disabled={busy || ocr.state === "running"} className={primary}>
              {busy ? t("saving") : t("save", { count: pages.length })}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                skipOcr();
                setOcr({ state: "idle", progress: 0, text: "" });
                setStep("pages");
              }}
              className={secondary}
            >
              {t("backToPages")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
