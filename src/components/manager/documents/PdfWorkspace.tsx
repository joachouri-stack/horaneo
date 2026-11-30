"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from "pdfjs-dist";
import { editDocumentAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { ui } from "@/components/ui/styles";
import { useRouter } from "@/i18n/navigation";
import { styleOfName } from "@/lib/documents/font-names";
import { fallbackFamily, FontRegistry, readLoadedFont, sampleColors, type PreviewSpan } from "./pdf-text";
import { openPdf } from "./pdfjs";

/**
 * Visionneuse des PDF (PDF.js, fichiers servis par Sirine) : toutes les pages,
 * zoom, miniatures sur ordinateur, page suivante/précédente sur téléphone.
 * En mode « editable », « Modifier » : on touche un texte, un panneau
 * s'ouvre pour le changer, et l'aperçu s'affiche dans la police, la taille
 * et la couleur du document. Aussi : ajouter un texte, effacer une zone,
 * signer ou tamponner, poser une image. Enregistré comme une nouvelle version.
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
  /** Nom de la police dans le PDF (« ABCDEF+Calibri-Bold »). */
  fontRef: string | null;
};

/** Famille générique d'une police du PDF, d'après son nom et ce que PDF.js en sait. */
function familyGuess(name: string, family: string): FontFamily {
  const clean = name.replace(/^[A-Z]{6}\+/, "");
  if (/courier|mono|consol|menlo|typewriter/i.test(clean) || family === "monospace") return "mono";
  if (/times|serif|roman|georgia|garamond|cambria|caladea|baskerville|didot|palatino|minion/i.test(clean))
    return /sans/i.test(clean) ? "sans" : "serif";
  if (family === "serif" && !/sans|arial|helvet|calibri|carlito|verdana/i.test(clean)) return "serif";
  return "sans";
}
type PageInfo = { proxy: PDFPageProxy; width: number; height: number; items: TextItem[] | null };
type Rect = { x: number; y: number; width: number; height: number };
type TextEdit = {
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
  fontRef: string | null;
  cover: Rect | null;
  coverColor: string;
  /** Couleur du texte d'origine (proposée en premier). */
  originalColor: string;
  /** Texte d'origine remplacé (pour le retrouver si on le touche de nouveau). */
  source: string | null;
};
type Edit =
  | TextEdit
  | ({ id: string; kind: "cover"; page: number; color: string } & Rect)
  | ({ id: string; kind: "image"; page: number; ref: string; data?: string; src: string } & Rect);
export type Tool = "replace" | "add" | "cover" | "sign" | "image";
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
const colorDistance = (a: string, b: string) => {
  const channels = (hex: string) =>
    [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  const [x, y] = [channels(a), channels(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** Largeur du panneau de modification d'un texte (écran d'ordinateur). */
const PANEL_WIDTH = 352;

/** Icônes des outils (traits simples, couleur du texte). */
const TOOL_ICONS: Record<Tool, string> = {
  replace: "M4 20h4L18.5 9.5a2.1 2.1 0 0 0-4-4L4 16v4Z M13.5 6.5l4 4",
  add: "M5 6V4h14v2 M12 4v16 M9 20h6",
  cover: "M7 21h10 M5.5 13.5 13 6l5 5-7.5 7.5H8Z M10 9.5l5 5",
  sign: "M3 17c3 0 4-6 6-6s1 6 3 6 2-3 4-3 2 2 5 2 M3 21h18",
  image: "M4 5h16v14H4Z M4 15l4-4 5 5 3-3 4 4 M15 9h.01",
};

function ToolIcon({ tool }: { tool: Tool }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={TOOL_ICONS[tool]} />
    </svg>
  );
}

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
  initialTool = "replace",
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
  /** Outil choisi à l'ouverture (« Signer » ou « Tamponner » depuis PDF Pro). */
  initialTool?: Tool;
}) {
  const t = useTranslations("manager.documents.viewer");
  const tEdit = useTranslations("manager.documents.editor");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const frame = useRef<HTMLDivElement>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  // Polices du document, remplies avec les textes de chaque page (objet stable, lu à l'affichage).
  const [fonts] = useState(() => new FontRegistry());
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const [failed, setFailed] = useState<"protected" | "error" | null>(null);
  const [fitScale, setFitScale] = useState(1);
  const [zoom, setZoom] = useState<number | null>(null);
  const [current, setCurrent] = useState(1);
  const [edits, setEdits] = useState<Edit[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>(initialTool);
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
        loaded = await openPdf(url, { fonts: editable });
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
  }, [url, editable]);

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

  // Mode « Modifier » : textes de chaque page et leurs polices (pour les toucher et les remplacer).
  useEffect(() => {
    if (!editable || pages.length === 0 || pages.every((page) => page.items)) return;
    let cancelled = false;
    void (async () => {
      const filled = await Promise.all(
        pages.map(async (page) => {
          if (page.items) return page;
          // Charge les polices de la page (nom réel, lettres) avant de lire les textes.
          await page.proxy.getOperatorList().catch(() => null);
          const content = await page.proxy.getTextContent();
          const items: TextItem[] = [];
          for (const item of content.items) {
            if (!("str" in item) || !item.str.trim()) continue;
            const [, , c, d, e, f] = item.transform as number[];
            const raw = page.proxy.commonObjs.has(item.fontName)
              ? page.proxy.commonObjs.get(item.fontName)
              : null;
            const loaded = readLoadedFont(item.fontName, raw);
            if (loaded) fonts.add(loaded);
            const name = loaded?.name ?? null;
            const style = name ? styleOfName(name) : { bold: false, italic: false };
            items.push({
              str: item.str,
              x: e,
              y: f,
              width: item.width,
              size: Math.hypot(c, d) || item.height,
              font: familyGuess(name ?? "", content.styles[item.fontName]?.fontFamily ?? ""),
              bold: style.bold,
              italic: style.italic,
              fontRef: name,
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
  }, [editable, pages, fonts]);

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
  /** Couleurs du fond et de l'encre sous une zone (image de la page affichée). */
  const colorsUnder = (page: number, rect: Rect) => {
    const canvas = pageRefs.current.get(page)?.querySelector("canvas");
    return canvas ? sampleColors(canvas, screenRect(page, rect)) : null;
  };

  const update = (id: string, change: Partial<TextEdit>) =>
    setEdits((list) =>
      list.map((edit) => (edit.id === id && edit.kind === "text" ? { ...edit, ...change } : edit)),
    );
  const remove = (id: string) => {
    setEdits((list) => list.filter((edit) => edit.id !== id));
    setSelected(null);
  };

  const replaceItem = (page: number, item: TextItem) => {
    const source = `${page}:${item.x}:${item.y}`;
    const existing = edits.find((edit) => edit.kind === "text" && edit.source === source);
    if (existing) {
      setSelected(existing.id);
      return;
    }
    const cover = {
      x: item.x - 1,
      y: item.y - item.size * 0.28,
      width: item.width + 2,
      height: item.size * 1.25,
    };
    const colors = colorsUnder(page, cover);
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
        font: item.font,
        bold: item.bold,
        italic: item.italic,
        color: colors?.text ?? COLORS[0],
        originalColor: colors?.text ?? COLORS[0],
        fontRef: item.fontRef,
        cover,
        coverColor: colors?.background ?? "#ffffff",
        source,
      },
    ]);
    setSelected(id);
  };

  const onPagePointerDown = (event: React.PointerEvent, page: number) => {
    if (!editable || event.target !== event.currentTarget) return;
    const point = localPoint(event, page);
    if (selected) {
      // Un premier toucher à côté ferme le panneau ouvert.
      setSelected(null);
      if (tool === "replace" || tool === "add") return;
    }
    if (tool === "add") {
      const [x, y] = toPdf(page, point[0], point[1]);
      const id = crypto.randomUUID();
      // Même police que le texte le plus proche de la page, s'il y en a.
      const near = pages[page - 1].items
        ?.map((item) => ({ item, distance: Math.hypot(item.x - x, item.y - y) }))
        .sort((a, b) => a.distance - b.distance)[0]?.item;
      setEdits((list) => [
        ...list,
        {
          id,
          kind: "text",
          page,
          x,
          y: y - (near?.size ?? 12) * 0.35,
          text: "",
          fontSize: Math.round((near?.size ?? 12) * 10) / 10,
          font: near?.font ?? "sans",
          bold: false,
          italic: false,
          color: COLORS[0],
          originalColor: COLORS[0],
          fontRef: near?.fontRef && !near.bold && !near.italic ? near.fontRef : null,
          cover: null,
          coverColor: "#ffffff",
          source: null,
        },
      ]);
      setSelected(id);
    } else if ((tool === "sign" || tool === "image") && armed) {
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
        // La zone prend la couleur du fond (pas toujours blanc).
        const color = colorsUnder(drawing.page, rect)?.background ?? "#ffffff";
        setEdits((list) => [...list, { id, kind: "cover", page: drawing.page, color, ...rect }]);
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
        if (edit.kind === "text") {
          const { id, originalColor, source, ...rest } = edit;
          void id;
          void originalColor;
          void source;
          if (!rest.text.trim())
            return rest.cover
              ? { kind: "cover" as const, page: rest.page, color: rest.coverColor, ...rest.cover }
              : null;
          return rest;
        }
        if (edit.kind === "image") {
          const { id, src, ...image } = edit;
          void id;
          void src;
          return image;
        }
        const { id, ...cover } = edit;
        void id;
        return cover;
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
  // Téléphone : le panneau occupe le bas de l'écran ; le texte modifié remonte au-dessus.
  useEffect(() => {
    if (!selected || !window.matchMedia("(max-width: 639px)").matches) return;
    const frameId = requestAnimationFrame(() =>
      document
        .querySelector(`[data-edit="${selected}"]`)
        ?.scrollIntoView({ block: "start", behavior: "smooth" }),
    );
    return () => cancelAnimationFrame(frameId);
  }, [selected]);
  const selectedEdit = useMemo(() => edits.find((edit) => edit.id === selected) ?? null, [edits, selected]);

  /** Aperçu d'un texte : lettres de la police du document si elle les a toutes, sinon police proche. */
  const preview = (edit: TextEdit): { lines: PreviewSpan[][]; exact: boolean } => {
    const lines = edit.text.split("\n");
    const name = edit.fontRef ? fonts.pick(edit.fontRef, edit) : null;
    const encoded = name ? lines.map((line) => fonts.encode(name, line)) : null;
    if (encoded && encoded.every((line): line is PreviewSpan[] => line !== null))
      return { lines: encoded, exact: true };
    return { lines: lines.map((line) => [{ fontId: null, text: line }]), exact: false };
  };

  if (failed) {
    return <p className={ui.warning}>{failed === "protected" ? t("protected") : t("error")}</p>;
  }

  const chip =
    "inline-flex min-h-11 items-center justify-center rounded-full border px-4 text-[0.95rem] font-medium transition";
  const chipOn = "border-accent bg-accent text-white";
  const chipOff = "border-hairline bg-white text-night hover:border-accent-line";
  const toolList: Tool[] = ["replace", "add", "cover", "sign", "image"];
  const signAssets = assets.filter((asset) => asset.kind === "signature");
  const stampAssets = assets.filter((asset) => asset.kind === "stamp");

  const assetButton = (asset: EditorAsset) => (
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
      className={`flex min-h-14 items-center gap-2 rounded-xl border-2 bg-white px-2 ${armed?.ref === `${asset.kind}:${asset.id}` ? "border-accent" : "border-hairline"}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- aperçu privé en data URL */}
      <img src={asset.src} alt="" className="h-10 w-24 object-contain" />
      <span className="text-sm text-night">{asset.name}</span>
    </button>
  );

  return (
    <div className="min-w-0 space-y-3">
      {editable && (
        <div className="space-y-3">
          {invoiceWarning && <p className={ui.warning}>{tEdit("invoiceWarning")}</p>}
          <div
            role="toolbar"
            aria-label={tEdit("tools")}
            className="grid grid-cols-5 gap-1 rounded-2xl border border-hairline bg-white p-1"
          >
            {toolList.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={tool === key}
                onClick={() => {
                  setTool(key);
                  setArmed(null);
                  setSelected(null);
                }}
                className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-1 text-[0.8125rem] font-medium leading-tight transition sm:flex-row sm:gap-2 sm:text-[0.95rem] ${
                  tool === key ? "bg-accent text-white" : "text-night hover:bg-mist-50"
                }`}
              >
                <ToolIcon tool={key} />
                <span className="text-center">{tEdit(`tool.${key}`)}</span>
              </button>
            ))}
          </div>
          <p className="text-sm text-ink-soft">{tEdit(`hint.${tool}`)}</p>
          {tool === "sign" && (
            <div className="space-y-2 rounded-2xl border border-hairline bg-white p-3">
              {signAssets.length === 0 && stampAssets.length === 0 ? (
                <p className="text-sm text-ink-soft">
                  {tEdit("noSignature")}{" "}
                  {signaturesHref && (
                    <a href={signaturesHref} className="font-medium text-accent underline">
                      {tEdit("createSignature")}
                    </a>
                  )}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {signAssets.map(assetButton)}
                  {stampAssets.map(assetButton)}
                </div>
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
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => goTo(current - 1)}
            disabled={current <= 1}
            aria-label={t("previous")}
            className={`${chip} ${chipOff} w-11 px-0 disabled:opacity-40`}
          >
            ‹
          </button>
          <span className="px-1 text-sm tabular-nums text-ink-soft" aria-live="polite">
            {pages.length > 0 ? t("pageOf", { page: current, total: pages.length }) : t("loading")}
          </span>
          <button
            type="button"
            onClick={() => goTo(current + 1)}
            disabled={current >= pages.length}
            aria-label={t("next")}
            className={`${chip} ${chipOff} w-11 px-0 disabled:opacity-40`}
          >
            ›
          </button>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => zoomBy(-1)}
            aria-label={t("zoomOut")}
            className={`${chip} ${chipOff} w-11 px-0`}
          >
            −
          </button>
          <button
            type="button"
            onClick={() => setZoom(null)}
            aria-pressed={zoom === null}
            aria-label={t("fit")}
            title={t("fit")}
            className={`${chip} ${chipOff} w-11 px-0 aria-pressed:border-accent-line aria-pressed:text-accent sm:w-auto sm:px-4`}
          >
            {/* Téléphone : une icône, pour que pages et zoom tiennent sur une seule ligne. */}
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-[18px] sm:hidden"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
            </svg>
            <span aria-hidden="true" className="hidden sm:inline">
              {t("fit")}
            </span>
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1)}
            aria-label={t("zoomIn")}
            className={`${chip} ${chipOff} w-11 px-0`}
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
            const pageWidth = info.width * scale;
            const pageHeight = info.height * scale;
            const pageEdits = edits.filter((edit) => edit.page === number);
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
                    {/* Aperçu : caches de la couleur du fond, nouveaux textes dans la police du document. */}
                    <svg
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0"
                      width={pageWidth}
                      height={pageHeight}
                    >
                      {pageEdits.map((edit) => {
                        if (edit.kind === "cover") {
                          const box = screenRect(number, edit);
                          return (
                            <rect
                              key={edit.id}
                              x={box.left}
                              y={box.top}
                              width={box.width}
                              height={box.height}
                              fill={edit.color}
                            />
                          );
                        }
                        if (edit.kind !== "text") return null;
                        const [left, baseline] = toScreen(number, edit.x, edit.y);
                        const size = edit.fontSize * scale;
                        const { lines, exact } = preview(edit);
                        const cover = edit.cover ? screenRect(number, edit.cover) : null;
                        return (
                          <g key={edit.id}>
                            {cover && (
                              <rect
                                x={cover.left}
                                y={cover.top}
                                width={cover.width}
                                height={cover.height}
                                fill={edit.coverColor}
                              />
                            )}
                            {lines.map((spans, line) => (
                              <text
                                key={line}
                                x={left}
                                y={baseline + line * size * 1.2}
                                fontSize={size}
                                fill={edit.color}
                                style={{ whiteSpace: "pre" }}
                                fontWeight={exact ? 400 : edit.bold ? 700 : 400}
                                fontStyle={!exact && edit.italic ? "italic" : "normal"}
                                fontFamily={fallbackFamily(edit.fontRef, edit.font)}
                              >
                                {spans.map((span, spanIndex) => (
                                  <tspan
                                    key={spanIndex}
                                    fontFamily={
                                      span.fontId
                                        ? `"${span.fontId}", ${fallbackFamily(edit.fontRef, edit.font)}`
                                        : undefined
                                    }
                                  >
                                    {span.text}
                                  </tspan>
                                ))}
                              </text>
                            ))}
                          </g>
                        );
                      })}
                    </svg>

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

                    {pageEdits.map((edit) => {
                      const active = selected === edit.id;
                      if (edit.kind === "image") {
                        const box = screenRect(number, edit);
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
                              <>
                                <button
                                  type="button"
                                  onClick={() => remove(edit.id)}
                                  className="absolute -top-12 left-0 inline-flex min-h-11 items-center rounded-full border border-danger-line bg-white px-3 text-sm font-medium text-danger-ink shadow"
                                >
                                  {tEdit("removeImage")}
                                </button>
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
                              </>
                            )}
                          </div>
                        );
                      }
                      if (edit.kind === "cover") {
                        const box = screenRect(number, edit);
                        return (
                          <div key={edit.id} className="absolute" style={box}>
                            <button
                              type="button"
                              aria-label={tEdit("coverLabel")}
                              onClick={() => setSelected(edit.id)}
                              className={`absolute inset-0 ${active ? "outline outline-2 outline-accent" : "outline-dashed outline-1 outline-ink-soft/40"}`}
                            />
                            {active && (
                              <button
                                type="button"
                                onClick={() => remove(edit.id)}
                                className="absolute -top-12 left-0 inline-flex min-h-11 items-center whitespace-nowrap rounded-full border border-danger-line bg-white px-3 text-sm font-medium text-danger-ink shadow"
                              >
                                {tEdit("removeCover")}
                              </button>
                            )}
                          </div>
                        );
                      }
                      // Texte : zone qu'on touche pour le rouvrir, qu'on glisse pour le déplacer.
                      const [left, baseline] = toScreen(number, edit.x, edit.y);
                      const size = edit.fontSize * scale;
                      const lines = edit.text.split("\n");
                      const widest = Math.max(1, ...lines.map((line) => line.length));
                      const width = Math.max(
                        edit.cover ? screenRect(number, edit.cover).width : 0,
                        widest * size * 0.55,
                        size * 3,
                      );
                      const height = lines.length * size * 1.2 + size * 0.3;
                      return (
                        <button
                          key={edit.id}
                          type="button"
                          data-edit={edit.id}
                          aria-label={tEdit("editText", { text: edit.text || "…" })}
                          onPointerDown={(event) => {
                            event.stopPropagation();
                            if (!active) {
                              setSelected(edit.id);
                              return;
                            }
                            event.currentTarget.setPointerCapture(event.pointerId);
                            const [sx, sy] = localPoint(event, number);
                            setMoving({ id: edit.id, dx: sx - left, dy: sy - baseline });
                          }}
                          onPointerMove={(event) => onPagePointerMove(event, number)}
                          onPointerUp={onPagePointerUp}
                          className={`absolute scroll-mt-28 rounded-sm ${active ? "cursor-move touch-none outline-dashed outline-2 outline-accent" : "outline-dashed outline-1 outline-accent/40"}`}
                          style={{ left: left - 2, top: baseline - size * 0.95, width: width + 4, height }}
                        />
                      );
                    })}

                    {selectedEdit?.kind === "text" &&
                      selectedEdit.page === number &&
                      (() => {
                        const edit = selectedEdit;
                        const [left, baseline] = toScreen(number, edit.x, edit.y);
                        const size = edit.fontSize * scale;
                        const below =
                          baseline + (edit.text.split("\n").length - 1) * size * 1.2 + size * 0.5 + 8;
                        const top = below + 260 > pageHeight ? Math.max(0, baseline - size - 268) : below;
                        const panelLeft = Math.max(0, Math.min(left - 2, pageWidth - PANEL_WIDTH));
                        const { exact } = preview(edit);
                        // Couleur d'origine d'abord ; une couleur presque identique n'est pas répétée.
                        const colors = [
                          edit.originalColor,
                          ...COLORS.filter((color) => colorDistance(color, edit.originalColor) > 60),
                        ];
                        return (
                          <div
                            role="dialog"
                            aria-label={tEdit("panelTitle")}
                            onPointerDown={(event) => event.stopPropagation()}
                            className="fixed inset-x-2 bottom-24 z-40 space-y-3 rounded-2xl border border-hairline bg-white p-3 shadow-xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-[var(--panel-left)] sm:top-[var(--panel-top)] sm:w-[22rem]"
                            style={
                              {
                                "--panel-left": `${panelLeft}px`,
                                "--panel-top": `${top}px`,
                              } as React.CSSProperties
                            }
                          >
                            <label className="block">
                              <span className="mb-1 block text-sm font-medium text-night">
                                {tEdit("textLabel")}
                              </span>
                              <textarea
                                value={edit.text}
                                autoFocus
                                onChange={(event) => update(edit.id, { text: event.target.value })}
                                rows={Math.min(4, Math.max(1, edit.text.split("\n").length))}
                                spellCheck
                                className={`${ui.input} min-h-11 resize-none py-2`}
                              />
                            </label>
                            <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
                              <span className="inline-flex items-center rounded-full border border-hairline">
                                <button
                                  type="button"
                                  onClick={() =>
                                    update(edit.id, { fontSize: Math.max(4, edit.fontSize - 1) })
                                  }
                                  aria-label={tEdit("smaller")}
                                  className="inline-flex size-11 items-center justify-center rounded-full font-medium text-night hover:bg-mist-50"
                                >
                                  A−
                                </button>
                                <span className="min-w-8 text-center text-sm tabular-nums text-ink-soft">
                                  {Math.round(edit.fontSize)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    update(edit.id, { fontSize: Math.min(144, edit.fontSize + 1) })
                                  }
                                  aria-label={tEdit("bigger")}
                                  className="inline-flex size-11 items-center justify-center rounded-full font-medium text-night hover:bg-mist-50"
                                >
                                  A+
                                </button>
                              </span>
                              <button
                                type="button"
                                aria-pressed={edit.bold}
                                aria-label={tEdit("bold")}
                                title={tEdit("bold")}
                                onClick={() => update(edit.id, { bold: !edit.bold })}
                                className={`${chip} ${edit.bold ? chipOn : chipOff} w-11 px-0 font-bold`}
                              >
                                G
                              </button>
                              <button
                                type="button"
                                aria-pressed={edit.italic}
                                aria-label={tEdit("italic")}
                                title={tEdit("italic")}
                                onClick={() => update(edit.id, { italic: !edit.italic })}
                                className={`${chip} ${edit.italic ? chipOn : chipOff} w-11 px-0 font-serif italic`}
                              >
                                I
                              </button>
                              <span role="group" aria-label={tEdit("colorLabel")} className="flex gap-1">
                                {colors.map((color, index) => (
                                  <button
                                    key={color}
                                    type="button"
                                    aria-pressed={edit.color === color}
                                    aria-label={
                                      color === edit.originalColor
                                        ? tEdit("colorOriginal")
                                        : tEdit(`color.${COLORS.indexOf(color)}` as "color.0")
                                    }
                                    title={
                                      color === edit.originalColor
                                        ? tEdit("colorOriginal")
                                        : tEdit(`color.${COLORS.indexOf(color)}` as "color.0")
                                    }
                                    onClick={() => update(edit.id, { color })}
                                    className={`size-11 shrink-0 rounded-full border-4 ${edit.color === color ? "border-accent" : "border-white"} ${index === 0 ? "ring-1 ring-hairline" : ""}`}
                                    style={{ backgroundColor: color }}
                                  />
                                ))}
                              </span>
                            </div>
                            <p className="text-[0.8125rem] text-ink-soft">
                              {edit.fontRef
                                ? exact
                                  ? tEdit("sameFont")
                                  : tEdit("closeFont")
                                : tEdit("newText")}
                            </p>
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => remove(edit.id)}
                                className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-danger-ink underline"
                              >
                                {edit.source ? tEdit("restoreText") : tEdit("remove")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelected(null)}
                                className="inline-flex min-h-11 items-center rounded-xl bg-brand px-5 font-medium text-white"
                              >
                                {tEdit("done")}
                              </button>
                            </div>
                          </div>
                        );
                      })()}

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
              onClick={() => {
                setEdits((list) => list.slice(0, -1));
                setSelected(null);
              }}
              className={`${chip} ${chipOff} disabled:opacity-40`}
            >
              {tEdit("undo")}
            </button>
            <button
              type="button"
              disabled={edits.length === 0 || saving}
              onClick={() => void save()}
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-brand px-5 font-medium text-white transition disabled:opacity-50"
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
