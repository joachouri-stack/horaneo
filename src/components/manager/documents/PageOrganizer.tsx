"use client";

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  documentPreviewAction,
  extractPagesAction,
  organizePagesAction,
} from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { ui } from "@/components/ui/styles";
import { useRouter } from "@/i18n/navigation";
import { openPdf } from "./pdfjs";

type Rotation = 0 | 90 | 180 | 270;
type Tile = { key: string; documentId: string; page: number; rotate: Rotation; selected: boolean };
type Candidate = { id: string; title: string; pageCount: number | null };

const turn = (value: Rotation, by: 90 | -90): Rotation => ((value + by + 360) % 360) as Rotation;

/** Vignette d'une page (rendue une fois, tournée à l'affichage). */
function Thumbnail({
  pdf,
  page,
  rotate,
  label,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  rotate: Rotation;
  label: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState(1.414);
  useEffect(() => {
    let task: { cancel: () => void } | null = null;
    let cancelled = false;
    void pdf.getPage(page).then((proxy) => {
      if (cancelled || !canvas.current) return;
      const base = proxy.getViewport({ scale: 1 });
      const viewport = proxy.getViewport({ scale: 220 / base.width });
      setRatio(base.height / base.width);
      canvas.current.width = Math.floor(viewport.width);
      canvas.current.height = Math.floor(viewport.height);
      const render = proxy.render({
        canvas: canvas.current,
        canvasContext: canvas.current.getContext("2d")!,
        viewport,
      });
      task = render;
      render.promise.catch(() => undefined);
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, page]);
  return (
    <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-mist-50">
      <canvas
        ref={canvas}
        role="img"
        aria-label={label}
        className="h-auto bg-white shadow-sm transition-transform"
        // Même largeur droite ou couchée : la page (même tournée) tient toujours dans le carré.
        style={{ transform: `rotate(${rotate}deg)`, width: `${88 / Math.max(1, ratio)}%` }}
      />
    </div>
  );
}

function SortableTile({
  tile,
  index,
  total,
  pdf,
  origin,
  onChange,
}: {
  tile: Tile;
  index: number;
  total: number;
  pdf: PDFDocumentProxy | undefined;
  /** Nom du document d'où vient la page (pages ajoutées d'un autre document). */
  origin: string | null;
  onChange: (
    action: "left" | "right" | "rotateLeft" | "rotateRight" | "duplicate" | "remove" | "select",
  ) => void;
}) {
  const t = useTranslations("manager.documents.organize");
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: tile.key,
  });
  const small =
    "inline-flex size-11 items-center justify-center rounded-lg text-lg text-night transition hover:bg-mist-50 disabled:opacity-30";
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`rounded-2xl border bg-white p-2 ${tile.selected ? "border-accent ring-2 ring-accent/30" : "border-hairline"} ${
        isDragging ? "z-10 shadow-xl" : ""
      }`}
    >
      <div
        {...attributes}
        {...listeners}
        className="cursor-grab touch-none"
        aria-label={t("dragLabel", { number: index + 1 })}
      >
        {pdf ? (
          <Thumbnail
            pdf={pdf}
            page={tile.page}
            rotate={tile.rotate}
            label={t("pageLabel", { number: index + 1 })}
          />
        ) : (
          <div className="aspect-square w-full animate-pulse rounded-lg bg-mist-50" />
        )}
      </div>
      <div className="mt-1 flex items-center justify-between gap-1 px-1">
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-night">
          <input
            type="checkbox"
            checked={tile.selected}
            onChange={() => onChange("select")}
            className="size-5 accent-[var(--color-accent)]"
          />
          {index + 1}
        </label>
        {origin && (
          <span className="truncate text-[0.75rem] text-ink-soft" title={origin}>
            {origin}
          </span>
        )}
      </div>
      <div className="grid grid-cols-3 gap-0.5">
        <button
          type="button"
          onClick={() => onChange("left")}
          disabled={index === 0}
          aria-label={t("moveLeft", { number: index + 1 })}
          className={small}
        >
          ←
        </button>
        <button
          type="button"
          onClick={() => onChange("rotateLeft")}
          aria-label={t("rotateLeft", { number: index + 1 })}
          className={small}
        >
          ↺
        </button>
        <button
          type="button"
          onClick={() => onChange("right")}
          disabled={index === total - 1}
          aria-label={t("moveRight", { number: index + 1 })}
          className={small}
        >
          →
        </button>
        <button
          type="button"
          onClick={() => onChange("duplicate")}
          aria-label={t("duplicate", { number: index + 1 })}
          className={small}
        >
          ⧉
        </button>
        <button
          type="button"
          onClick={() => onChange("rotateRight")}
          aria-label={t("rotateRight", { number: index + 1 })}
          className={small}
        >
          ↻
        </button>
        <button
          type="button"
          onClick={() => onChange("remove")}
          disabled={total === 1}
          aria-label={t("remove", { number: index + 1 })}
          className={`${small} text-danger-ink hover:bg-danger-soft`}
        >
          ×
        </button>
      </div>
    </li>
  );
}

/**
 * Organiser les pages : glisser pour réordonner (ou flèches), tourner,
 * dupliquer, retirer ; ajouter les pages d'un autre document (fusion) ;
 * copier la sélection dans un nouveau document (extraction). Enregistré
 * comme une nouvelle version.
 */
export function PageOrganizer({
  tenantId,
  documentId,
  title,
  url,
  candidates,
  locked,
}: {
  tenantId: string;
  documentId: string;
  title: string;
  url: string;
  candidates: Candidate[];
  /** Document verrouillé : extraction seulement. */
  locked: boolean;
}) {
  const t = useTranslations("manager.documents.organize");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [pdfs, setPdfs] = useState(new Map<string, PDFDocumentProxy>());
  const [titles, setTitles] = useState(new Map<string, string>([[documentId, title]]));
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [initial, setInitial] = useState<string>("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mergeId, setMergeId] = useState("");
  const [extractTitle, setExtractTitle] = useState("");
  const [extracting, setExtracting] = useState(false);
  const counter = useRef(0);
  const nextKey = () => `t${(counter.current += 1)}`;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    let cancelled = false;
    let opened: PDFDocumentProxy | null = null;
    void openPdf(url)
      .then((pdf) => {
        opened = pdf;
        if (cancelled) return;
        setPdfs((map) => new Map(map).set(documentId, pdf));
        const list = Array.from({ length: pdf.numPages }, (_, index) => ({
          key: `t${index + 1}`,
          documentId,
          page: index + 1,
          rotate: 0 as Rotation,
          selected: false,
        }));
        counter.current = pdf.numPages;
        setTiles(list);
        setInitial(JSON.stringify(list.map(({ documentId: id, page, rotate }) => [id, page, rotate])));
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      void opened?.destroy();
    };
  }, [url, documentId]);

  const layout = tiles.map(({ documentId: id, page, rotate }) => ({ documentId: id, page, rotate }));
  const changed =
    initial !== "" &&
    JSON.stringify(layout.map((entry) => [entry.documentId, entry.page, entry.rotate])) !== initial;
  const selected = tiles.filter((tile) => tile.selected);

  const change = (
    key: string,
    action: Parameters<React.ComponentProps<typeof SortableTile>["onChange"]>[0],
  ) =>
    setTiles((list) => {
      const index = list.findIndex((tile) => tile.key === key);
      const tile = list[index];
      switch (action) {
        case "left":
          return index > 0 ? arrayMove(list, index, index - 1) : list;
        case "right":
          return index < list.length - 1 ? arrayMove(list, index, index + 1) : list;
        case "rotateLeft":
          return list.map((item) => (item.key === key ? { ...item, rotate: turn(item.rotate, -90) } : item));
        case "rotateRight":
          return list.map((item) => (item.key === key ? { ...item, rotate: turn(item.rotate, 90) } : item));
        case "duplicate":
          return [
            ...list.slice(0, index + 1),
            { ...tile, key: nextKey(), selected: false },
            ...list.slice(index + 1),
          ];
        case "remove":
          return list.length > 1 ? list.filter((item) => item.key !== key) : list;
        case "select":
          return list.map((item) => (item.key === key ? { ...item, selected: !item.selected } : item));
      }
    });

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setTiles((list) =>
      arrayMove(
        list,
        list.findIndex((tile) => tile.key === active.id),
        list.findIndex((tile) => tile.key === over.id),
      ),
    );
  };

  const addDocument = async () => {
    if (!mergeId) return;
    setBusy(true);
    setError("");
    try {
      const preview = await documentPreviewAction(tenantId, mergeId);
      if (!preview) throw new Error("not_found");
      const pdf = pdfs.get(preview.id) ?? (await openPdf(preview.url));
      setPdfs((map) => new Map(map).set(preview.id, pdf));
      setTitles((map) => new Map(map).set(preview.id, preview.title));
      setTiles((list) => [
        ...list,
        ...Array.from({ length: pdf.numPages }, (_, index) => ({
          key: nextKey(),
          documentId: preview.id,
          page: index + 1,
          rotate: 0 as Rotation,
          selected: false,
        })),
      ]);
      setMergeId("");
    } catch {
      setError(t("addError"));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await organizePagesAction(tenantId, documentId, layout);
      if (!result.ok) {
        setError(tErrors(result.error));
        setBusy(false);
        return;
      }
      router.push(`/espace/${tenantId}/documents/${documentId}`);
    } catch {
      setError(t("networkError"));
      setBusy(false);
    }
  };

  const extract = async () => {
    if (selected.length === 0 || !extractTitle.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await extractPagesAction(
        tenantId,
        documentId,
        selected.map(({ documentId: id, page, rotate }) => ({ documentId: id, page, rotate })),
        extractTitle,
      );
      if (!result.ok) {
        setError(tErrors(result.error));
        setBusy(false);
        return;
      }
      router.push(`/espace/${tenantId}/documents/${(result.data as { id: string }).id}`);
    } catch {
      setError(t("networkError"));
      setBusy(false);
    }
  };

  if (failed) return <p className={ui.warning}>{t("loadError")}</p>;

  const chip =
    "inline-flex min-h-11 items-center justify-center rounded-full border border-hairline bg-white px-4 text-[0.95rem] font-medium text-night transition hover:border-accent-line disabled:opacity-40";

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-soft">{locked ? t("lockedHint") : t("hint")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() =>
            setTiles((list) => list.map((tile) => ({ ...tile, selected: selected.length !== list.length })))
          }
          className={chip}
        >
          {selected.length === tiles.length && tiles.length > 0 ? t("selectNone") : t("selectAll")}
        </button>
        {!locked && (
          <>
            <button
              type="button"
              disabled={selected.length === 0}
              onClick={() =>
                setTiles((list) =>
                  list.map((tile) => (tile.selected ? { ...tile, rotate: turn(tile.rotate, 90) } : tile)),
                )
              }
              className={chip}
            >
              {t("rotateSelection")}
            </button>
            <button
              type="button"
              disabled={selected.length === 0 || selected.length === tiles.length}
              onClick={() => setTiles((list) => list.filter((tile) => !tile.selected))}
              className={`${chip} text-danger-ink`}
            >
              {t("removeSelection", { count: selected.length })}
            </button>
          </>
        )}
        <button
          type="button"
          disabled={selected.length === 0}
          onClick={() => setExtracting(true)}
          className={chip}
        >
          {t("extractSelection", { count: selected.length })}
        </button>
      </div>

      {extracting && selected.length > 0 && (
        <div className={`${ui.card} space-y-3`}>
          <label htmlFor="extract-title" className={ui.label}>
            {t("extractTitle")}
          </label>
          <input
            id="extract-title"
            value={extractTitle}
            onChange={(event) => setExtractTitle(event.target.value)}
            placeholder={t("extractPlaceholder", { title })}
            maxLength={200}
            className={ui.input}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !extractTitle.trim()}
              onClick={() => void extract()}
              className={`${ui.primaryButton} sm:w-auto`}
            >
              {t("extractButton", { count: selected.length })}
            </button>
            <button
              type="button"
              onClick={() => setExtracting(false)}
              className={`${ui.secondaryButton} sm:w-auto`}
            >
              {t("cancel")}
            </button>
          </div>
        </div>
      )}

      {tiles.length === 0 ? (
        <p className="p-6 text-center text-ink-soft">{t("loading")}</p>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={tiles.map((tile) => tile.key)} strategy={rectSortingStrategy}>
            <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {tiles.map((tile, index) => (
                <SortableTile
                  key={tile.key}
                  tile={tile}
                  index={index}
                  total={tiles.length}
                  pdf={pdfs.get(tile.documentId)}
                  origin={tile.documentId === documentId ? null : (titles.get(tile.documentId) ?? null)}
                  onChange={(action) => change(tile.key, action)}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}

      {!locked && candidates.length > 0 && (
        <section aria-labelledby="merge-title" className={`${ui.card} space-y-3`}>
          <h2 id="merge-title" className="font-display text-[1.1rem] font-semibold text-night">
            {t("mergeTitle")}
          </h2>
          <p className="text-sm text-ink-soft">{t("mergeHint")}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="merge-document" className="sr-only">
              {t("mergeTitle")}
            </label>
            <select
              id="merge-document"
              value={mergeId}
              onChange={(event) => setMergeId(event.target.value)}
              className={`${ui.input} sm:flex-1`}
            >
              <option value="">{t("mergeChoose")}</option>
              {candidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.pageCount
                    ? t("mergeOption", { title: candidate.title, count: candidate.pageCount })
                    : candidate.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!mergeId || busy}
              onClick={() => void addDocument()}
              className={`${ui.secondaryButton} sm:w-auto`}
            >
              {t("mergeButton")}
            </button>
          </div>
        </section>
      )}

      {!locked && (
        <div className="sticky bottom-20 z-30 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-hairline bg-white/95 p-2 shadow-lg backdrop-blur sm:p-3 lg:bottom-4">
          <p className="text-sm text-ink-soft">{t("count", { count: tiles.length })}</p>
          {error && (
            <p role="alert" className="text-sm font-medium text-danger-ink">
              {error}
            </p>
          )}
          <button
            type="button"
            disabled={!changed || busy}
            onClick={() => void save()}
            className="inline-flex min-h-12 items-center justify-center rounded-xl bg-accent px-5 font-medium text-white transition hover:bg-accent-strong disabled:opacity-50"
          >
            {busy ? t("saving") : t("save")}
          </button>
        </div>
      )}
      {locked && error && (
        <p role="alert" className={ui.error}>
          {error}
        </p>
      )}
    </div>
  );
}
