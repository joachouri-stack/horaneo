"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from "pdfjs-dist";
import { editDocumentAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { ui } from "@/components/ui/styles";
import { useRouter } from "@/i18n/navigation";
import { openPdf } from "./pdfjs";

/**
 * Visionneuse des PDF (PDF.js, fichiers servis par Sirine) : toutes les pages,
 * zoom, miniatures sur ordinateur, page suivante/précédente sur téléphone.
 * En mode « editable », outils de « Modifier » : remplacer un texte (touchez-le),
 * ajouter un texte, masquer une zone ; enregistrés comme une nouvelle version.
 */

type FontFamily = "sans" | "serif" | "mono";
type TextItem = {
  str: string;
  x: number;
  y: number;
  width: number;
  size: number;
  font: FontFamily;
  bold: boolean;
  italic: boolean;
};

/** Polices d'écran proches des polices standard du PDF enregistré (Helvetica, Times, Courier). */
const FONT_CSS: Record<FontFamily, string> = {
  sans: 'Helvetica, Arial, "Liberation Sans", "Nimbus Sans", sans-serif',
  serif: '"Times New Roman", Times, "Liberation Serif", "Nimbus Roman", serif',
  mono: '"Courier New", Courier, "Liberation Mono", monospace',
};

/** Famille et style d'une police du PDF, d'après son nom (« ABCDEF+Arial-BoldMT ») et ce que PDF.js en sait. */
function fontStyleOf(
  name: string,
  family: string,
  flags: { bold?: boolean; italic?: boolean },
): Pick<TextItem, "font" | "bold" | "italic"> {
  const clean = name.replace(/^[A-Z]{6}\+/, "");
  const font: FontFamily =
    /courier|mono|consol|menlo|typewriter/i.test(clean) || family === "monospace"
      ? "mono"
      : /times|serif|roman|georgia|garamond|cambria|book|baskerville|didot|palatino|minion/i.test(clean) &&
          !/sans/i.test(clean)
        ? "serif"
        : family === "serif" && !/sans|arial|helvet|calibri|verdana/i.test(clean)
          ? "serif"
          : "sans";
  return {
    font,
    bold: Boolean(flags.bold) || /bold|black|heavy|semibold|demi|,b\b/i.test(clean),
    italic: Boolean(flags.italic) || /italic|oblique|,i\b/i.test(clean),
  };
}
type PageInfo = { proxy: PDFPageProxy; width: number; height: number; items: TextItem[] | null };
type Rect = { x: number; y: number; width: number; height: number };
type Edit =
  | {
      id: string;
      kind: "text";
      page: number;
      x: number;
      y: number;
      text: string;
      fontSize: number;
      font: FontFamily;
      bold: boolean;
      italic: boolean;
      color: string;
      cover: Rect | null;
    }
  | ({ id: string; kind: "cover"; page: number } & Rect)
  | ({ id: string; kind: "image"; page: number; ref: string; data?: string; src: string } & Rect);
type Tool = "replace" | "add" | "cover" | "signature" | "stamp" | "image";
/** Tampon ou signature enregistrés (aperçu en data URL). */
export type EditorAsset = {
  id: string;
  kind: "stamp" | "signature";
  name: string;
  width: number;
  height: number;
  src: string;
};
/** Image prête à poser (choisie dans la liste ou importée). */
type Armed = {
  ref: string;
  src: string;
  data?: string;
  width: number;
  height: number;
  kind: "stamp" | "signature" | "image";
};
/** Largeur proposée à la pose, en points PDF (modifiable ensuite). */
const PLACED_WIDTH = { signature: 150, stamp: 110, image: 180 } as const;

const COLORS = ["#111111", "#1e3a8a", "#b91c1c"];
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

/** Une page : rendue en image quand elle approche de l'écran ; calque d'édition par-dessus. */
function PdfPage({
  info,
  number,
  scale,
  children,
  onVisible,
  registerRef,
}: {
  info: PageInfo;
  number: number;
  scale: number;
  children?: React.ReactNode;
  onVisible: (page: number) => void;
  registerRef: (page: number, element: HTMLDivElement | null) => void;
}) {
  const t = useTranslations("manager.documents.viewer");
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setNear(true);
          if (entry.intersectionRatio > 0.5) onVisible(number);
        }
      },
      { rootMargin: "600px 0px", threshold: [0, 0.5] },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [number, onVisible]);

  useEffect(() => {
    if (!near || !canvas.current) return;
    const viewport = info.proxy.getViewport({ scale });
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const target = canvas.current;
    target.width = Math.floor(viewport.width * ratio);
    target.height = Math.floor(viewport.height * ratio);
    const task = info.proxy.render({
      canvas: target,
      canvasContext: target.getContext("2d")!,
      viewport,
      transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
    });
    task.promise.catch(() => undefined);
    return () => task.cancel();
  }, [near, info.proxy, scale]);

  return (
    <div
      ref={(element) => {
        holder.current = element;
        registerRef(number, element);
      }}
      data-page={number}
      className="relative mx-auto bg-white shadow-[0_1px_4px_rgba(15,24,48,.15)]"
      style={{ width: info.width * scale, height: info.height * scale }}
    >
      <canvas
        ref={canvas}
        role="img"
        aria-label={t("pageLabel", { number })}
        className="absolute inset-0 h-full w-full"
      />
      {children}
    </div>
  );
}

export function PdfWorkspace({
  url,
  editable = false,
  tenantId,
  documentId,
  invoiceWarning = false,
  assets = [],
  signaturesHref,
}: {
  url: string;
  editable?: boolean;
  tenantId?: string;
  documentId?: string;
  /** Document classé dans les factures : rappel de la règle (avoir plutôt que modification). */
  invoiceWarning?: boolean;
  /** Signatures de la personne et tampons de l'entreprise (si le pack les inclut). */
  assets?: EditorAsset[];
  /** Page « Mes signatures » (aucune signature enregistrée). */
  signaturesHref?: string;
}) {
  const t = useTranslations("manager.documents.viewer");
  const tEdit = useTranslations("manager.documents.editor");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const frame = useRef<HTMLDivElement>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const [failed, setFailed] = useState<"protected" | "error" | null>(null);
  const [fitScale, setFitScale] = useState(1);
  const [zoom, setZoom] = useState<number | null>(null);
  const [current, setCurrent] = useState(1);
  const [edits, setEdits] = useState<Edit[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("replace");
  const [drawing, setDrawing] = useState<{
    page: number;
    start: [number, number];
    end: [number, number];
  } | null>(null);
  const [moving, setMoving] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const [resizing, setResizing] = useState<{ id: string; ratio: number } | null>(null);
  const [armed, setArmed] = useState<Armed | null>(null);
  const [imageError, setImageError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const scale = zoom ?? fitScale;

  // Chargement du PDF et de la taille de chaque page.
  useEffect(() => {
    let cancelled = false;
    let loaded: PDFDocumentProxy | null = null;
    void (async () => {
      try {
        loaded = await openPdf(url);
        const list: PageInfo[] = [];
        for (let number = 1; number <= loaded.numPages; number += 1) {
          const proxy = await loaded.getPage(number);
          const viewport = proxy.getViewport({ scale: 1 });
          list.push({ proxy, width: viewport.width, height: viewport.height, items: null });
        }
        if (cancelled) return;
        setPdf(loaded);
        setPages(list);
      } catch (cause) {
        if (!cancelled)
          setFailed(cause instanceof Error && cause.name === "PasswordException" ? "protected" : "error");
      }
    })();
    return () => {
      cancelled = true;
      void loaded?.destroy();
    };
  }, [url]);

  // Largeur disponible : zoom « ajusté à la largeur » par défaut.
  useEffect(() => {
    const element = frame.current;
    if (!element || pages.length === 0) return;
    const widest = Math.max(...pages.map((page) => page.width));
    const update = () => setFitScale(Math.max(0.3, Math.min(2.5, (element.clientWidth - 16) / widest)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [pages]);

  // Mode « Modifier » : textes de chaque page (pour les toucher et les remplacer).
  useEffect(() => {
    if (!editable || pages.length === 0 || pages.every((page) => page.items)) return;
    let cancelled = false;
    void (async () => {
      const filled = await Promise.all(
        pages.map(async (page) => {
          if (page.items) return page;
          // Charge les polices de la page (nom réel, gras, italique) avant de lire les textes.
          await page.proxy.getOperatorList().catch(() => null);
          const content = await page.proxy.getTextContent();
          const items: TextItem[] = [];
          for (const item of content.items) {
            if (!("str" in item) || !item.str.trim()) continue;
            const [, , c, d, e, f] = item.transform as number[];
            // Police d'origine : nom réel (chargé avec la page) et famille devinée par PDF.js.
            const loaded = page.proxy.commonObjs.has(item.fontName)
              ? (page.proxy.commonObjs.get(item.fontName) as {
                  name?: string;
                  bold?: boolean;
                  italic?: boolean;
                })
              : null;
            items.push({
              str: item.str,
              x: e,
              y: f,
              width: item.width,
              size: Math.hypot(c, d) || item.height,
              ...fontStyleOf(loaded?.name ?? item.fontName, content.styles[item.fontName]?.fontFamily ?? "", {
                bold: loaded?.bold,
                italic: loaded?.italic,
              }),
            });
          }
          return { ...page, items };
        }),
      );
      if (!cancelled) setPages(filled);
    })();
    return () => {
      cancelled = true;
    };
  }, [editable, pages]);

  const viewportOf = useCallback(
    (page: number): PageViewport => pages[page - 1].proxy.getViewport({ scale }),
    [pages, scale],
  );
  /** Point de l'écran (dans la page) → point PDF, et l'inverse. */
  const toPdf = (page: number, x: number, y: number) =>
    viewportOf(page).convertToPdfPoint(x, y) as [number, number];
  const toScreen = (page: number, x: number, y: number) =>
    viewportOf(page).convertToViewportPoint(x, y) as [number, number];
  const screenRect = (page: number, rect: Rect) => {
    const [x1, y1] = toScreen(page, rect.x, rect.y);
    const [x2, y2] = toScreen(page, rect.x + rect.width, rect.y + rect.height);
    return {
      left: Math.min(x1, x2),
      top: Math.min(y1, y2),
      width: Math.abs(x2 - x1),
      height: Math.abs(y2 - y1),
    };
  };
  const localPoint = (event: React.PointerEvent | React.MouseEvent, page: number): [number, number] => {
    const box = pageRefs.current.get(page)!.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  const update = (id: string, change: Partial<Extract<Edit, { kind: "text" }>>) =>
    setEdits((list) =>
      list.map((edit) => (edit.id === id && edit.kind === "text" ? { ...edit, ...change } : edit)),
    );
  const remove = (id: string) => {
    setEdits((list) => list.filter((edit) => edit.id !== id));
    setSelected(null);
  };

  const replaceItem = (page: number, item: TextItem) => {
    const id = crypto.randomUUID();
    setEdits((list) => [
      ...list,
      {
        id,
        kind: "text",
        page,
        x: item.x,
        y: item.y,
        text: item.str,
        fontSize: Math.round(item.size * 10) / 10,
        // Même police que le texte remplacé (famille, gras, italique).
        font: item.font,
        bold: item.bold,
        italic: item.italic,
        color: COLORS[0],
        cover: {
          x: item.x - 1,
          y: item.y - item.size * 0.28,
          width: item.width + 2,
          height: item.size * 1.25,
        },
      },
    ]);
    setSelected(id);
  };

  const onPagePointerDown = (event: React.PointerEvent, page: number) => {
    if (!editable || event.target !== event.currentTarget) return;
    const point = localPoint(event, page);
    if (tool === "add") {
      const [x, y] = toPdf(page, point[0], point[1]);
      const id = crypto.randomUUID();
      setEdits((list) => [
        ...list,
        {
          id,
          kind: "text",
          page,
          x,
          y: y - 10,
          text: "",
          fontSize: 12,
          font: "sans",
          bold: false,
          italic: false,
          color: COLORS[0],
          cover: null,
        },
      ]);
      setSelected(id);
    } else if ((tool === "signature" || tool === "stamp" || tool === "image") && armed) {
      // Image posée centrée sur le point touché, à sa largeur proposée.
      const width = PLACED_WIDTH[armed.kind];
      const height = (width * armed.height) / armed.width;
      const [cx, cy] = toPdf(page, point[0], point[1]);
      const id = crypto.randomUUID();
      setEdits((list) => [
        ...list,
        {
          id,
          kind: "image",
          page,
          ref: armed.ref,
          data: armed.data,
          src: armed.src,
          x: cx - width / 2,
          y: cy - height / 2,
          width,
          height,
        },
      ]);
      setSelected(id);
    } else if (tool === "cover") {
      event.currentTarget.setPointerCapture(event.pointerId);
      setDrawing({ page, start: point, end: point });
    } else {
      setSelected(null);
    }
  };

  const onPagePointerMove = (event: React.PointerEvent, page: number) => {
    if (drawing && drawing.page === page) setDrawing({ ...drawing, end: localPoint(event, page) });
    if (moving) {
      const [sx, sy] = localPoint(event, page);
      const [x, y] = toPdf(page, sx - moving.dx, sy - moving.dy);
      setEdits((list) =>
        list.map((edit) => {
          if (edit.id !== moving.id || edit.page !== page) return edit;
          if (edit.kind === "text") return { ...edit, x, y };
          // Image : le point saisi est son coin haut gauche à l'écran.
          if (edit.kind === "image") return { ...edit, x, y: y - edit.height };
          return edit;
        }),
      );
    }
    if (resizing) {
      const [sx] = localPoint(event, page);
      setEdits((list) =>
        list.map((edit) => {
          if (edit.id !== resizing.id || edit.kind !== "image" || edit.page !== page) return edit;
          const [left] = toScreen(page, edit.x, edit.y);
          const width = Math.max(20, Math.min(600, (sx - left) / scale));
          const height = width * resizing.ratio;
          // Le haut de l'image reste en place : seul le bas descend.
          return { ...edit, y: edit.y + edit.height - height, width, height };
        }),
      );
    }
  };

  const onPagePointerUp = () => {
    if (drawing) {
      const [x1, y1] = toPdf(drawing.page, ...drawing.start);
      const [x2, y2] = toPdf(drawing.page, ...drawing.end);
      const rect = {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        width: Math.abs(x2 - x1),
        height: Math.abs(y2 - y1),
      };
      if (rect.width > 3 && rect.height > 3) {
        const id = crypto.randomUUID();
        setEdits((list) => [...list, { id, kind: "cover", page: drawing.page, ...rect }]);
        setSelected(id);
      }
      setDrawing(null);
    }
    setMoving(null);
    setResizing(null);
  };

  const save = async () => {
    if (!tenantId || !documentId) return;
    const payload = edits
      .map((edit) => {
        const { id, ...rest } = edit;
        void id;
        if (rest.kind === "text" && !rest.text.trim())
          return rest.cover ? { kind: "cover" as const, page: rest.page, ...rest.cover } : null;
        if (rest.kind === "image") {
          const { src, ...image } = rest;
          void src;
          return image;
        }
        return rest;
      })
      .filter(Boolean);
    if (payload.length === 0) return;
    setSaving(true);
    setError("");
    try {
      const result = await editDocumentAction(tenantId, documentId, payload);
      if (!result.ok) {
        setError(tErrors(result.error));
        setSaving(false);
        return;
      }
      router.push(`/espace/${tenantId}/documents/${documentId}`);
    } catch {
      setError(tEdit("networkError"));
      setSaving(false);
    }
  };

  const goTo = (page: number) => {
    const target = Math.min(Math.max(page, 1), pages.length);
    pageRefs.current.get(target)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const zoomBy = (direction: 1 | -1) => {
    const next =
      direction > 0
        ? ZOOMS.find((value) => value > scale + 0.01)
        : [...ZOOMS].reverse().find((value) => value < scale - 0.01);
    if (next) setZoom(next);
  };
  const onVisible = useCallback((page: number) => setCurrent(page), []);
  const registerRef = useCallback((page: number, element: HTMLDivElement | null) => {
    if (element) pageRefs.current.set(page, element);
    else pageRefs.current.delete(page);
  }, []);
  const selectedEdit = useMemo(() => edits.find((edit) => edit.id === selected) ?? null, [edits, selected]);

  if (failed) {
    return <p className={ui.warning}>{failed === "protected" ? t("protected") : t("error")}</p>;
  }

  const chip =
    "inline-flex min-h-11 items-center justify-center rounded-full border px-4 text-[0.95rem] font-medium transition";
  const chipOn = "border-accent bg-accent text-white";
  const chipOff = "border-hairline bg-white text-night hover:border-accent-line";

  return (
    <div className="min-w-0 space-y-3">
      {editable && (
        <div className="space-y-3">
          {invoiceWarning && <p className={ui.warning}>{tEdit("invoiceWarning")}</p>}
          <p className="text-sm text-ink-soft">{tEdit(`hint.${tool}`)}</p>
          <div role="toolbar" aria-label={tEdit("tools")} className="flex flex-wrap gap-2">
            {(
              [
                "replace",
                "add",
                "cover",
                "signature",
                ...(assets.some((asset) => asset.kind === "stamp") ? (["stamp"] as const) : []),
                "image",
              ] as const
            ).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={tool === key}
                onClick={() => {
                  setTool(key);
                  setArmed(null);
                }}
                className={`${chip} ${tool === key ? chipOn : chipOff}`}
              >
                {tEdit(`tool.${key}`)}
              </button>
            ))}
          </div>
          {selectedEdit?.kind === "text" && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-hairline bg-white p-2">
              <button
                type="button"
                onClick={() => update(selectedEdit.id, { fontSize: Math.max(4, selectedEdit.fontSize - 1) })}
                aria-label={tEdit("smaller")}
                className={`${chip} ${chipOff}`}
              >
                A−
              </button>
              <span className="min-w-12 text-center text-sm tabular-nums text-ink-soft">
                {Math.round(selectedEdit.fontSize)}
              </span>
              <button
                type="button"
                onClick={() =>
                  update(selectedEdit.id, { fontSize: Math.min(144, selectedEdit.fontSize + 1) })
                }
                aria-label={tEdit("bigger")}
                className={`${chip} ${chipOff}`}
              >
                A+
              </button>
              <span role="group" aria-label={tEdit("fontLabel")} className="flex gap-1">
                {(["sans", "serif", "mono"] as const).map((family) => (
                  <button
                    key={family}
                    type="button"
                    aria-pressed={selectedEdit.font === family}
                    title={tEdit(`font.${family}`)}
                    aria-label={tEdit(`font.${family}`)}
                    onClick={() => update(selectedEdit.id, { font: family })}
                    className={`${chip} ${selectedEdit.font === family ? chipOn : chipOff}`}
                    style={{ fontFamily: FONT_CSS[family] }}
                  >
                    Aa
                  </button>
                ))}
              </span>
              <button
                type="button"
                aria-pressed={selectedEdit.bold}
                onClick={() => update(selectedEdit.id, { bold: !selectedEdit.bold })}
                className={`${chip} ${selectedEdit.bold ? chipOn : chipOff} font-bold`}
              >
                {tEdit("bold")}
              </button>
              <button
                type="button"
                aria-pressed={selectedEdit.italic}
                onClick={() => update(selectedEdit.id, { italic: !selectedEdit.italic })}
                className={`${chip} ${selectedEdit.italic ? chipOn : chipOff} italic`}
              >
                {tEdit("italic")}
              </button>
              {COLORS.map((color, index) => (
                <button
                  key={color}
                  type="button"
                  aria-pressed={selectedEdit.color === color}
                  aria-label={tEdit(`color.${index}` as "color.0")}
                  onClick={() => update(selectedEdit.id, { color })}
                  className={`size-11 rounded-full border-4 ${selectedEdit.color === color ? "border-accent" : "border-white"}`}
                  style={{ backgroundColor: color }}
                />
              ))}
              <button
                type="button"
                onClick={() => remove(selectedEdit.id)}
                className={`${chip} border-danger-line bg-white text-danger-ink`}
              >
                {tEdit("remove")}
              </button>
            </div>
          )}
          {(tool === "signature" || tool === "stamp") && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-hairline bg-white p-2">
              {assets.filter((asset) => asset.kind === tool).length === 0 ? (
                <p className="px-2 text-sm text-ink-soft">
                  {tEdit("noSignature")}{" "}
                  {signaturesHref && (
                    <a href={signaturesHref} className="font-medium text-accent underline">
                      {tEdit("createSignature")}
                    </a>
                  )}
                </p>
              ) : (
                assets
                  .filter((asset) => asset.kind === tool)
                  .map((asset) => (
                    <button
                      key={asset.id}
                      type="button"
                      aria-pressed={armed?.ref === `${asset.kind}:${asset.id}`}
                      onClick={() =>
                        setArmed({
                          ref: `${asset.kind}:${asset.id}`,
                          src: asset.src,
                          width: asset.width,
                          height: asset.height,
                          kind: asset.kind,
                        })
                      }
                      className={`flex min-h-14 items-center gap-2 rounded-xl border-2 px-2 ${armed?.ref === `${asset.kind}:${asset.id}` ? "border-accent" : "border-hairline"}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- aperçu privé en data URL */}
                      <img src={asset.src} alt="" className="h-10 w-24 object-contain" />
                      <span className="text-sm text-night">{asset.name}</span>
                    </button>
                  ))
              )}
            </div>
          )}
          {tool === "image" && (
            <div className="space-y-2 rounded-2xl border border-hairline bg-white p-3">
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label={tEdit("imageLabel")}
                className={ui.fileInput}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  setImageError("");
                  if (!file) return;
                  if (file.size > 5 * 1024 * 1024) {
                    setImageError(tErrors("document_too_large"));
                    return;
                  }
                  const reader = new FileReader();
                  reader.onload = () => {
                    const src = String(reader.result);
                    const image = new Image();
                    image.onload = () =>
                      setArmed({
                        ref: "upload",
                        src,
                        data: src.slice(src.indexOf(",") + 1),
                        width: image.width,
                        height: image.height,
                        kind: "image",
                      });
                    image.onerror = () => setImageError(tErrors("document_unsupported"));
                    image.src = src;
                  };
                  reader.readAsDataURL(file);
                }}
              />
              {imageError && <p className="text-sm font-medium text-danger-ink">{imageError}</p>}
            </div>
          )}
          {selectedEdit?.kind === "image" && (
            <button
              type="button"
              onClick={() => remove(selectedEdit.id)}
              className={`${chip} border-danger-line bg-white text-danger-ink`}
            >
              {tEdit("removeImage")}
            </button>
          )}
          {selectedEdit?.kind === "cover" && (
            <button
              type="button"
              onClick={() => remove(selectedEdit.id)}
              className={`${chip} border-danger-line bg-white text-danger-ink`}
            >
              {tEdit("removeCover")}
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => goTo(current - 1)}
            disabled={current <= 1}
            aria-label={t("previous")}
            className={`${chip} ${chipOff} disabled:opacity-40`}
          >
            ‹
          </button>
          <span className="text-sm tabular-nums text-ink-soft" aria-live="polite">
            {pages.length > 0 ? t("pageOf", { page: current, total: pages.length }) : t("loading")}
          </span>
          <button
            type="button"
            onClick={() => goTo(current + 1)}
            disabled={current >= pages.length}
            aria-label={t("next")}
            className={`${chip} ${chipOff} disabled:opacity-40`}
          >
            ›
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => zoomBy(-1)}
            aria-label={t("zoomOut")}
            className={`${chip} ${chipOff}`}
          >
            −
          </button>
          <button
            type="button"
            onClick={() => setZoom(null)}
            className={`${chip} ${zoom === null ? chipOn : chipOff}`}
          >
            {t("fit")}
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1)}
            aria-label={t("zoomIn")}
            className={`${chip} ${chipOff}`}
          >
            +
          </button>
        </div>
      </div>

      <div className="flex gap-3">
        {pages.length > 1 && (
          <nav
            aria-label={t("thumbnails")}
            className="hidden max-h-[80vh] w-28 shrink-0 space-y-2 overflow-y-auto pr-1 lg:block"
          >
            {pages.map((page, index) => (
              <button
                key={index}
                type="button"
                onClick={() => goTo(index + 1)}
                aria-current={current === index + 1 ? "page" : undefined}
                className="block w-full rounded-lg border-2 border-transparent p-0.5 text-center text-xs text-ink-soft aria-[current=page]:border-accent"
              >
                <PdfThumbnail page={page} />
                {index + 1}
              </button>
            ))}
          </nav>
        )}
        <div
          ref={frame}
          className="max-h-[80vh] min-w-0 flex-1 space-y-4 overflow-auto rounded-[1.4rem] border border-hairline bg-mist-50 p-2 sm:p-4"
        >
          {!pdf && <p className="p-6 text-center text-ink-soft">{t("loading")}</p>}
          {pages.map((info, index) => {
            const number = index + 1;
            return (
              <PdfPage
                key={number}
                info={info}
                number={number}
                scale={scale}
                onVisible={onVisible}
                registerRef={registerRef}
              >
                {editable && (
                  <div
                    className={`absolute inset-0 ${tool === "add" ? "cursor-text" : tool === "cover" ? "cursor-crosshair" : armed ? "cursor-copy" : ""}`}
                    style={{ touchAction: tool === "cover" || moving ? "none" : "auto" }}
                    onPointerDown={(event) => onPagePointerDown(event, number)}
                    onPointerMove={(event) => onPagePointerMove(event, number)}
                    onPointerUp={onPagePointerUp}
                  >
                    {tool === "replace" &&
                      info.items?.map((item, itemIndex) => {
                        const box = screenRect(number, {
                          x: item.x,
                          y: item.y - item.size * 0.25,
                          width: item.width,
                          height: item.size * 1.2,
                        });
                        return (
                          <button
                            key={itemIndex}
                            type="button"
                            title={item.str}
                            aria-label={tEdit("replaceItem", { text: item.str })}
                            onClick={() => replaceItem(number, item)}
                            className="absolute rounded-sm bg-accent/0 outline-accent/40 hover:bg-accent/10 hover:outline"
                            style={box}
                          />
                        );
                      })}
                    {edits
                      .filter((edit) => edit.page === number)
                      .map((edit) => {
                        if (edit.kind === "image") {
                          const box = screenRect(number, edit);
                          const active = selected === edit.id;
                          return (
                            <div key={edit.id} className="absolute" style={box}>
                              {/* eslint-disable-next-line @next/next/no-img-element -- image locale (data URL) */}
                              <img
                                src={edit.src}
                                alt=""
                                draggable={false}
                                onPointerDown={(event) => {
                                  event.stopPropagation();
                                  setSelected(edit.id);
                                  event.currentTarget.setPointerCapture(event.pointerId);
                                  const [sx, sy] = localPoint(event, number);
                                  setMoving({ id: edit.id, dx: sx - box.left, dy: sy - box.top });
                                }}
                                onPointerMove={(event) => onPagePointerMove(event, number)}
                                onPointerUp={onPagePointerUp}
                                className={`h-full w-full cursor-move touch-none select-none ${active ? "outline outline-2 outline-accent" : "outline-dashed outline-1 outline-accent/40"}`}
                              />
                              {active && (
                                <button
                                  type="button"
                                  aria-label={tEdit("resize")}
                                  onPointerDown={(event) => {
                                    event.stopPropagation();
                                    event.currentTarget.setPointerCapture(event.pointerId);
                                    setResizing({ id: edit.id, ratio: edit.height / edit.width });
                                  }}
                                  onPointerMove={(event) => onPagePointerMove(event, number)}
                                  onPointerUp={onPagePointerUp}
                                  className="absolute -bottom-4 -right-4 size-9 cursor-nwse-resize touch-none rounded-full border-2 border-white bg-accent shadow"
                                />
                              )}
                            </div>
                          );
                        }
                        if (edit.kind === "cover") {
                          return (
                            <button
                              key={edit.id}
                              type="button"
                              aria-label={tEdit("coverLabel")}
                              onClick={() => setSelected(edit.id)}
                              className={`absolute bg-white ${selected === edit.id ? "outline outline-2 outline-accent" : "outline-dashed outline-1 outline-ink-soft/40"}`}
                              style={screenRect(number, edit)}
                            />
                          );
                        }
                        const [left, baseline] = toScreen(number, edit.x, edit.y);
                        const size = edit.fontSize * scale;
                        const lines = Math.max(1, edit.text.split("\n").length);
                        return (
                          <div key={edit.id}>
                            {edit.cover && (
                              <div className="absolute bg-white" style={screenRect(number, edit.cover)} />
                            )}
                            <div className="absolute" style={{ left, top: baseline - size * 0.95 }}>
                              {selected === edit.id && (
                                <button
                                  type="button"
                                  aria-label={tEdit("move")}
                                  onPointerDown={(event) => {
                                    event.stopPropagation();
                                    event.currentTarget.setPointerCapture(event.pointerId);
                                    const [sx, sy] = localPoint(event, number);
                                    setMoving({ id: edit.id, dx: sx - left, dy: sy - baseline });
                                  }}
                                  onPointerMove={(event) => onPagePointerMove(event, number)}
                                  onPointerUp={onPagePointerUp}
                                  className="absolute -top-11 left-0 flex size-10 sm:-left-11 sm:top-0 cursor-move touch-none items-center justify-center rounded-full bg-accent text-white shadow"
                                >
                                  ✥
                                </button>
                              )}
                              <textarea
                                value={edit.text}
                                autoFocus={selected === edit.id}
                                onFocus={() => setSelected(edit.id)}
                                onChange={(event) => update(edit.id, { text: event.target.value })}
                                aria-label={tEdit("textLabel")}
                                rows={lines}
                                spellCheck
                                className={`block resize-none overflow-hidden whitespace-pre bg-transparent p-0 leading-[1.2] outline-none ${
                                  selected === edit.id ? "ring-2 ring-accent/50" : "ring-1 ring-accent/20"
                                }`}
                                style={{
                                  fontSize: size,
                                  fontWeight: edit.bold ? 700 : 400,
                                  fontStyle: edit.italic ? "italic" : "normal",
                                  color: edit.color,
                                  fontFamily: FONT_CSS[edit.font],
                                  width: Math.max(
                                    size * 4,
                                    (Math.max(...edit.text.split("\n").map((line) => line.length)) + 2) *
                                      size *
                                      0.56,
                                  ),
                                  height: lines * size * 1.2 + 4,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    {drawing?.page === number && (
                      <div
                        className="absolute border-2 border-dashed border-accent bg-white/80"
                        style={{
                          left: Math.min(drawing.start[0], drawing.end[0]),
                          top: Math.min(drawing.start[1], drawing.end[1]),
                          width: Math.abs(drawing.end[0] - drawing.start[0]),
                          height: Math.abs(drawing.end[1] - drawing.start[1]),
                        }}
                      />
                    )}
                  </div>
                )}
              </PdfPage>
            );
          })}
        </div>
      </div>

      {editable && (
        <div className="sticky bottom-20 z-30 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-hairline bg-white/95 p-2 shadow-lg backdrop-blur sm:p-3 lg:bottom-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-night">{tEdit("changes", { count: edits.length })}</p>
            <p className="text-[0.8125rem] text-ink-soft">{tEdit("saveHint")}</p>
          </div>
          {error && (
            <p role="alert" className="text-sm font-medium text-danger-ink">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={edits.length === 0 || saving}
              onClick={() => setEdits([])}
              className={`${chip} ${chipOff} disabled:opacity-40`}
            >
              {tEdit("undoAll")}
            </button>
            <button
              type="button"
              disabled={edits.length === 0 || saving}
              onClick={() => void save()}
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-accent px-5 font-medium text-white transition hover:bg-accent-strong disabled:opacity-50"
            >
              {saving ? tEdit("saving") : tEdit("save")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Miniature d'une page (barre latérale, ordinateur). */
function PdfThumbnail({ page }: { page: PageInfo }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!canvas.current) return;
    const viewport = page.proxy.getViewport({ scale: 100 / page.width });
    canvas.current.width = Math.floor(viewport.width);
    canvas.current.height = Math.floor(viewport.height);
    const task = page.proxy.render({
      canvas: canvas.current,
      canvasContext: canvas.current.getContext("2d")!,
      viewport,
    });
    task.promise.catch(() => undefined);
    return () => task.cancel();
  }, [page]);
  return <canvas ref={canvas} aria-hidden="true" className="mb-1 w-full bg-white shadow-sm" />;
}
