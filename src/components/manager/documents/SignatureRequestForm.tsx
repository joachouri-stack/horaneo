"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PageViewport } from "pdfjs-dist";
import { createSignatureRequestAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { ui } from "@/components/ui/styles";
import { useRouter } from "@/i18n/navigation";
import { openPdf } from "./pdfjs";

type Signer = {
  key: string;
  name: string;
  email: string;
  customerId: string | null;
  /** Emplacement choisi (points PDF) ; vide : bas de la dernière page. */
  field: { page: number; x: number; y: number } | null;
};

const FIELD = { width: 170, height: 60 };
const COLORS = ["#4f46e5", "#0f766e", "#b45309", "#be185d", "#1d4ed8", "#6d28d9"];

/**
 * Envoi d'un document à signer : les personnes (nom, e-mail), l'emplacement de
 * chaque signature (touchez la page), l'ordre, le délai et un message.
 */
export function SignatureRequestForm({
  tenantId,
  documentId,
  url,
  customer,
}: {
  tenantId: string;
  documentId: string;
  url: string;
  /** Fiche cliente du document : proposée comme première personne. */
  customer: { id: string; name: string; email: string | null } | null;
}) {
  const t = useTranslations("manager.documents.signature");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const counter = useRef(1);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [viewport, setViewport] = useState<PageViewport | null>(null);
  const [signers, setSigners] = useState<Signer[]>([
    {
      key: "s1",
      name: customer?.name ?? "",
      email: customer?.email ?? "",
      customerId: customer?.id ?? null,
      field: null,
    },
  ]);
  const [active, setActive] = useState("s1");
  const [sequential, setSequential] = useState(false);
  const [days, setDays] = useState(14);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let opened: PDFDocumentProxy | null = null;
    void openPdf(url)
      .then((loaded) => {
        opened = loaded;
        setPdf(loaded);
        setPageNumber(loaded.numPages);
      })
      .catch(() => setError(t("loadError")));
    return () => void opened?.destroy();
  }, [url, t]);

  // Page affichée à la largeur disponible.
  useEffect(() => {
    if (!pdf || !canvas.current) return;
    let task: { cancel: () => void } | null = null;
    void pdf.getPage(pageNumber).then((page) => {
      const target = canvas.current;
      if (!target) return;
      const base = page.getViewport({ scale: 1 });
      // Largeur de la zone d'affichage (le cadre autour de la page, pas la page elle-même).
      const width = (target.parentElement?.parentElement?.clientWidth ?? 640) - 16;
      // Page entière visible : limitée à la largeur disponible et aux trois quarts de la hauteur de l'écran.
      const view = page.getViewport({
        scale: Math.min(1.6, width / base.width, (window.innerHeight * 0.75) / base.height),
      });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      target.width = Math.floor(view.width * ratio);
      target.height = Math.floor(view.height * ratio);
      target.style.width = `${view.width}px`;
      target.style.height = `${view.height}px`;
      setViewport(view);
      const render = page.render({
        canvas: target,
        canvasContext: target.getContext("2d")!,
        viewport: view,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      });
      task = render;
      render.promise.catch(() => undefined);
    });
    return () => task?.cancel();
  }, [pdf, pageNumber]);

  const update = (key: string, change: Partial<Signer>) =>
    setSigners((list) => list.map((signer) => (signer.key === key ? { ...signer, ...change } : signer)));

  const place = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!viewport) return;
    const box = event.currentTarget.getBoundingClientRect();
    const [px, py] = viewport.convertToPdfPoint(event.clientX - box.left, event.clientY - box.top) as [
      number,
      number,
    ];
    update(active, { field: { page: pageNumber, x: px - FIELD.width / 2, y: py - FIELD.height / 2 } });
  };

  const submit = async () => {
    setError("");
    const total = pdf?.numPages ?? 1;
    const payload = {
      documentId,
      sequential,
      message,
      expiresInDays: days,
      // Sans emplacement choisi : en bas de la dernière page, côte à côte.
      signers: signers.map((signer, index) => ({
        name: signer.name,
        email: signer.email,
        customerId: signer.customerId,
        page: signer.field?.page ?? total,
        x: signer.field?.x ?? 40 + (index % 3) * (FIELD.width + 10),
        y: signer.field?.y ?? 70 + Math.floor(index / 3) * (FIELD.height + 30),
        ...FIELD,
      })),
    };
    setBusy(true);
    try {
      const result = await createSignatureRequestAction(tenantId, payload);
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

  const fieldBox = (signer: Signer) => {
    if (!viewport || !signer.field || signer.field.page !== pageNumber) return null;
    const [x1, y1] = viewport.convertToViewportPoint(signer.field.x, signer.field.y) as [number, number];
    const [x2, y2] = viewport.convertToViewportPoint(
      signer.field.x + FIELD.width,
      signer.field.y + FIELD.height,
    ) as [number, number];
    return {
      left: Math.min(x1, x2),
      top: Math.min(y1, y2),
      width: Math.abs(x2 - x1),
      height: Math.abs(y2 - y1),
    };
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
      <div className="space-y-4">
        <section className={`${ui.card} space-y-4`} aria-labelledby="signers-title">
          <h2 id="signers-title" className="font-display text-[1.1rem] font-semibold text-night">
            {t("signersTitle")}
          </h2>
          <ol className="space-y-4">
            {signers.map((signer, index) => (
              <li
                key={signer.key}
                className={`space-y-2 rounded-xl border-2 p-3 ${active === signer.key ? "border-accent" : "border-hairline"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium text-night">
                    <span
                      aria-hidden="true"
                      className="size-3 rounded-full"
                      style={{ backgroundColor: COLORS[index % COLORS.length] }}
                    />
                    {t("signerNumber", { number: index + 1 })}
                  </span>
                  {signers.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSigners((list) => list.filter((item) => item.key !== signer.key));
                        if (active === signer.key) setActive(signers[0].key);
                      }}
                      className="min-h-11 text-sm font-medium text-danger-ink underline"
                    >
                      {t("removeSigner")}
                    </button>
                  )}
                </div>
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-night">{t("name")}</span>
                  <input
                    value={signer.name}
                    onChange={(event) => update(signer.key, { name: event.target.value })}
                    maxLength={120}
                    className={ui.input}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-night">{t("email")}</span>
                  <input
                    type="email"
                    value={signer.email}
                    onChange={(event) => update(signer.key, { email: event.target.value })}
                    maxLength={254}
                    className={ui.input}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setActive(signer.key);
                    if (signer.field) setPageNumber(signer.field.page);
                  }}
                  className="min-h-11 text-sm font-medium text-accent underline"
                >
                  {signer.field
                    ? t("placedOn", { page: signer.field.page })
                    : active === signer.key
                      ? t("placeHint")
                      : t("placeChoose")}
                </button>
              </li>
            ))}
          </ol>
          {signers.length < 10 && (
            <button
              type="button"
              onClick={() => {
                counter.current += 1;
                const key = `s${counter.current}`;
                setSigners((list) => [...list, { key, name: "", email: "", customerId: null, field: null }]);
                setActive(key);
              }}
              className={`${ui.secondaryButton} sm:w-auto`}
            >
              {t("addSigner")}
            </button>
          )}
        </section>
        <section className={`${ui.card} space-y-4`}>
          {signers.length > 1 && (
            <label className="flex items-start gap-3 text-night">
              <input
                type="checkbox"
                checked={sequential}
                onChange={(event) => setSequential(event.target.checked)}
                className="mt-1 size-5 accent-[var(--color-accent)]"
              />
              <span>{t("sequential")}</span>
            </label>
          )}
          <label className="block">
            <span className={ui.label}>{t("expires")}</span>
            <select
              value={days}
              onChange={(event) => setDays(Number(event.target.value))}
              className={ui.input}
            >
              {[7, 14, 30].map((value) => (
                <option key={value} value={value}>
                  {t("days", { count: value })}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={ui.label}>{t("message")}</span>
            <textarea
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              maxLength={1000}
              rows={3}
              placeholder={t("messagePlaceholder")}
              className={ui.input}
            />
          </label>
          {error && (
            <p role="alert" className={ui.error}>
              {error}
            </p>
          )}
          <button type="button" disabled={busy} onClick={() => void submit()} className={ui.primaryButton}>
            {busy ? t("sending") : t("send", { count: signers.length })}
          </button>
          <p className="text-sm text-ink-soft">{t("sendHint")}</p>
        </section>
      </div>

      <section aria-labelledby="place-title" className="min-w-0 space-y-3">
        <h2 id="place-title" className="font-display text-[1.1rem] font-semibold text-night">
          {t("placeTitle")}
        </h2>
        <p className="text-sm text-ink-soft">{t("placeIntro")}</p>
        {pdf && pdf.numPages > 1 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPageNumber((value) => Math.max(1, value - 1))}
              disabled={pageNumber <= 1}
              aria-label={t("previousPage")}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-hairline bg-white disabled:opacity-40"
            >
              ‹
            </button>
            <span className="text-sm text-ink-soft">
              {t("pageOf", { page: pageNumber, total: pdf.numPages })}
            </span>
            <button
              type="button"
              onClick={() => setPageNumber((value) => Math.min(pdf.numPages, value + 1))}
              disabled={pageNumber >= pdf.numPages}
              aria-label={t("nextPage")}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-hairline bg-white disabled:opacity-40"
            >
              ›
            </button>
          </div>
        )}
        <div className="overflow-auto rounded-[1.4rem] border border-hairline bg-mist-50 p-2">
          <div
            role="presentation"
            className="relative mx-auto w-fit cursor-crosshair bg-white shadow"
            onClick={place}
          >
            <canvas ref={canvas} aria-label={t("pageLabel", { page: pageNumber })} />
            {signers.map((signer, index) => {
              const box = fieldBox(signer);
              if (!box) return null;
              const color = COLORS[index % COLORS.length];
              return (
                <div
                  key={signer.key}
                  className="pointer-events-none absolute flex items-end overflow-hidden rounded-md border-2 border-dashed p-1 text-[0.6875rem] font-medium leading-tight"
                  style={{ ...box, borderColor: color, color, backgroundColor: `${color}14` }}
                >
                  <span className="truncate">{signer.name || t("signerNumber", { number: index + 1 })}</span>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
