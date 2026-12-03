"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  moveDocumentAction,
  quickShareAction,
  starDocumentAction,
  trashDocumentAction,
} from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { Link, useRouter } from "@/i18n/navigation";
import { driveToast } from "./drive-toast";
import { pdfFileName } from "./ShareFileButton";

/** Le navigateur sait-il partager un fichier (téléphone) ? */
function canShareFiles() {
  if (typeof navigator === "undefined" || typeof navigator.canShare !== "function") return false;
  return navigator.canShare({
    files: [new File([new Uint8Array(1)], "document.pdf", { type: "application/pdf" })],
  });
}

/** Nom du fichier partagé : le nom du document, avec l'extension de son type. */
function sharedFileName(title: string, type: string) {
  if (type === "application/pdf") return pdfFileName(title);
  const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[type];
  return extension ? pdfFileName(title).replace(/\.pdf$/, `.${extension}`) : pdfFileName(title);
}

type Folder = { id: string; name: string; color: string | null };
type View = "main" | "share" | "move";

const ITEM =
  "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[0.9375rem] font-medium text-night transition hover:bg-mist-50 disabled:opacity-50";

function Icon({ path, className = "text-ink-soft" }: { path: string; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`size-[18px] shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

const ICONS = {
  share: "M12 3v12M7 8l5-5 5 5M5 14v6h14v-6",
  move: "M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5zM10 13h6M13 10l3 3-3 3",
  star: "m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
  edit: "M4 20h4l10.5-10.5a2.1 2.1 0 0 0-4-4L4 16v4zM13.5 6.5l4 4",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  back: "m15 6-6 6 6 6",
  mail: "M4 6h16v12H4zM4 7l8 6 8-6",
  chat: "M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z",
  apps: "M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  folder:
    "M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z",
  check: "m5 12 5 5 9-10",
};

/**
 * Menu « ⋮ » d'un document du Drive : partager (e-mail, WhatsApp, autres applications, lien),
 * déplacer vers un dossier, favori, modifier, corbeille. S'ouvre par-dessus la carte.
 */
export function DriveFileMenu({
  tenantId,
  documentId,
  title,
  starred,
  canTrash,
  folders,
  noFolderLabel,
  currentFolderId,
  editHref,
  fileUrl,
  trashDays,
  shareDays,
  className = "absolute right-2 top-2 z-20",
}: {
  tenantId: string;
  documentId: string;
  title: string;
  starred: boolean;
  canTrash: boolean;
  folders: Folder[];
  noFolderLabel: string;
  currentFolderId: string | null;
  editHref: string;
  /** Adresse du fichier (téléchargement signé), pour le partager tel quel depuis un téléphone. */
  fileUrl: string | null;
  trashDays: number;
  shareDays: number;
  /** Place du bouton sur la carte ou la ligne. */
  className?: string;
}) {
  const t = useTranslations("manager.documents.menu");
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("main");
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  // Téléphone : le fichier lui-même, partagé seul (ni texte ni lien sous le document).
  const [file, setFile] = useState<File | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const done = (text: string, error = false) => {
    driveToast(text, error);
    setOpen(false);
    if (!error) router.refresh();
  };

  /** Lien de partage (valable quelques jours), créé seulement quand il sert. */
  const createLink = async () => {
    if (link) return link;
    const result = await quickShareAction(tenantId, documentId);
    if (!result.ok || !result.data) return null;
    setLink(result.data.url);
    return result.data.url;
  };

  const openShare = async () => {
    setView("share");
    setBusy(true);
    try {
      if (canShareFiles() && fileUrl) {
        // Téléphone : le fichier lui-même, prêt à partager dès le toucher.
        if (!file) {
          const response = await fetch(fileUrl, { credentials: "same-origin" });
          if (!response.ok) throw new Error("file");
          const blob = await response.blob();
          setFile(new File([blob], sharedFileName(title, blob.type), { type: blob.type }));
        }
      } else if (!(await createLink())) done(t("failed"), true);
    } catch {
      done(t("failed"), true);
    } finally {
      setBusy(false);
    }
  };

  const run = async (action: () => Promise<{ ok: boolean }>, success: string) => {
    setBusy(true);
    try {
      const result = await action();
      done(result.ok ? success : t("failed"), !result.ok);
    } catch {
      done(t("failed"), true);
    } finally {
      setBusy(false);
    }
  };

  const message = link ? `${title}\n${link}` : "";
  const back = (
    <button type="button" onClick={() => setView("main")} className={`${ITEM} text-ink-soft`}>
      <Icon path={ICONS.back} />
      {t("back")}
    </button>
  );

  let panel: ReactNode;
  if (view === "share") {
    // Le menu ne s'affiche qu'après un clic : le navigateur est connu.
    const canShareApps = typeof navigator.share === "function";
    const phone = canShareFiles() && Boolean(fileUrl);
    panel = phone ? (
      <>
        {back}
        <p className="px-3 pb-1 text-[0.8125rem] text-ink-soft">
          {busy || !file ? t("fileLoading") : t("shareFileHint")}
        </p>
        <button
          type="button"
          disabled={!file}
          onClick={() => {
            if (!file) return;
            // Le fichier seul : la messagerie n'affiche que le document, sans lien dessous.
            navigator.share({ files: [file] }).catch(() => undefined);
            setOpen(false);
          }}
          className={ITEM}
        >
          <Icon path={ICONS.share} className="text-accent" />
          {t("shareFile")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void createLink()
              .then((url) => (url ? navigator.clipboard?.writeText(url) : Promise.reject()))
              .then(() => done(t("linkCopied")))
              .catch(() => done(t("failed"), true));
          }}
          className={ITEM}
        >
          <Icon path={ICONS.link} className="text-accent" />
          {t("copyLink")}
        </button>
      </>
    ) : (
      <>
        {back}
        <p className="px-3 pb-1 text-[0.8125rem] text-ink-soft">
          {busy ? t("shareLoading") : t("shareHint", { days: shareDays })}
        </p>
        <a
          href={
            link
              ? `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(message)}`
              : undefined
          }
          aria-disabled={!link}
          onClick={() => setOpen(false)}
          className={`${ITEM} ${link ? "" : "pointer-events-none opacity-50"}`}
        >
          <Icon path={ICONS.mail} className="text-accent" />
          {t("shareEmail")}
        </a>
        <a
          href={link ? `https://wa.me/?text=${encodeURIComponent(message)}` : undefined}
          target="_blank"
          rel="noopener noreferrer"
          aria-disabled={!link}
          onClick={() => setOpen(false)}
          className={`${ITEM} ${link ? "" : "pointer-events-none opacity-50"}`}
        >
          <Icon path={ICONS.chat} className="text-[#1f9d55]" />
          {t("shareWhatsapp")}
        </a>
        {canShareApps && (
          <button
            type="button"
            disabled={!link}
            onClick={() => {
              if (!link) return;
              navigator.share({ title, url: link }).catch(() => undefined);
              setOpen(false);
            }}
            className={ITEM}
          >
            <Icon path={ICONS.apps} className="text-accent" />
            {t("shareOther")}
          </button>
        )}
        <button
          type="button"
          disabled={!link}
          onClick={() => {
            if (!link) return;
            void navigator.clipboard
              ?.writeText(link)
              .then(() => done(t("linkCopied")))
              .catch(() => done(t("failed"), true));
          }}
          className={ITEM}
        >
          <Icon path={ICONS.link} className="text-accent" />
          {t("copyLink")}
        </button>
      </>
    );
  } else if (view === "move") {
    panel = (
      <>
        {back}
        <p className="px-3 pb-1 text-[0.8125rem] text-ink-soft">{t("moveTitle")}</p>
        <div className="max-h-72 overflow-y-auto">
          {[...folders, { id: "", name: noFolderLabel, color: null }].map((folder) => {
            const here = (folder.id || null) === currentFolderId;
            return (
              <button
                key={folder.id || "none"}
                type="button"
                disabled={busy || here}
                onClick={() =>
                  run(
                    () => moveDocumentAction(tenantId, documentId, folder.id || null),
                    t("moved", { folder: folder.name }),
                  )
                }
                className={ITEM}
              >
                <span style={folder.color ? { color: folder.color } : undefined}>
                  <Icon path={ICONS.folder} className={folder.color ? "" : "text-ink-soft"} />
                </span>
                <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                {here && <Icon path={ICONS.check} className="text-accent" />}
              </button>
            );
          })}
        </div>
      </>
    );
  } else {
    panel = (
      <>
        <button type="button" onClick={openShare} className={ITEM}>
          <Icon path={ICONS.share} />
          {t("share")}
        </button>
        <button type="button" onClick={() => setView("move")} className={ITEM}>
          <Icon path={ICONS.move} />
          {t("move")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(
              () => starDocumentAction(tenantId, documentId, !starred),
              starred ? t("unstarred") : t("starred"),
            )
          }
          className={ITEM}
        >
          <Icon path={ICONS.star} className={starred ? "fill-[#f5b301] text-[#f5b301]" : "text-ink-soft"} />
          {starred ? t("unstar") : t("star")}
        </button>
        <Link href={editHref} className={ITEM}>
          <Icon path={ICONS.edit} />
          {t("edit")}
        </Link>
        {canTrash && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (!window.confirm(t("trashConfirm", { title, days: trashDays }))) return;
              const data = new FormData();
              data.set("tenantId", tenantId);
              data.set("documentId", documentId);
              void run(() => trashDocumentAction(null, data), t("trashed"));
            }}
            className={`${ITEM} text-danger hover:bg-danger-soft`}
          >
            <Icon path={ICONS.trash} className="text-danger" />
            {t("trash")}
          </button>
        )}
      </>
    );
  }

  return (
    <div ref={root} className={`${className} ${open ? "!z-40" : ""}`}>
      <button
        type="button"
        aria-label={t("open", { title })}
        aria-expanded={open}
        onClick={() => {
          setView("main");
          setOpen(!open);
        }}
        // Zone à toucher de 44 px (confort au doigt) ; la pastille visible reste petite sur la vignette.
        className="group/menu -m-1 flex size-11 items-center justify-center rounded-full"
      >
        <span className="flex size-9 items-center justify-center rounded-full bg-white/95 text-night shadow-[0_1px_4px_rgba(15,24,48,.15)] transition group-hover/menu:bg-white group-hover/menu:text-accent">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="currentColor">
            <circle cx="12" cy="5" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="12" cy="19" r="1.8" />
          </svg>
        </span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-11 w-64 rounded-2xl border border-hairline bg-white p-1.5 shadow-[0_18px_40px_-18px_rgba(15,24,48,.45)] max-sm:fixed max-sm:inset-x-3 max-sm:bottom-24 max-sm:top-auto max-sm:w-auto"
        >
          {panel}
        </div>
      )}
    </div>
  );
}
