"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { folderColorAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { Link, useRouter } from "@/i18n/navigation";
import { driveToast } from "./drive-toast";

/** Menu « ⋮ » d'un dossier du Drive : sa couleur, et le lien pour le renommer ou le supprimer. */
export function DriveFolderMenu({
  tenantId,
  categoryId,
  name,
  color,
  colors,
  manageHref,
}: {
  tenantId: string;
  categoryId: string;
  name: string;
  color: string | null;
  colors: readonly string[];
  manageHref: string;
}) {
  const t = useTranslations("manager.documents.folderMenu");
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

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

  const choose = async (next: string | null) => {
    setBusy(true);
    try {
      const result = await folderColorAction(tenantId, categoryId, next);
      driveToast(result.ok ? t("colored") : t("failed"), !result.ok);
      if (result.ok) {
        setOpen(false);
        router.refresh();
      }
    } catch {
      driveToast(t("failed"), true);
    } finally {
      setBusy(false);
    }
  };

  const current = color ?? colors[0];
  return (
    <div ref={root} className={`absolute right-1 top-1/2 -translate-y-1/2 ${open ? "z-40" : "z-20"}`}>
      <button
        type="button"
        aria-label={t("open", { name })}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex size-11 items-center justify-center rounded-full text-ink-soft transition hover:bg-mist-50 hover:text-night"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="currentColor">
          <circle cx="12" cy="5" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="12" cy="19" r="1.8" />
        </svg>
      </button>
      {open && (
        <div className="absolute right-0 top-11 w-60 rounded-2xl border border-hairline bg-white p-3 shadow-[0_18px_40px_-18px_rgba(15,24,48,.45)] max-sm:fixed max-sm:inset-x-3 max-sm:bottom-24 max-sm:top-auto max-sm:w-auto">
          <p className="text-[0.8125rem] font-medium text-ink-soft">{t("color")}</p>
          <div role="radiogroup" aria-label={t("color")} className="mt-2 grid grid-cols-6 gap-2">
            {colors.map((item) => (
              <button
                key={item}
                type="button"
                role="radio"
                aria-checked={item === current}
                aria-label={t("colorN", { n: colors.indexOf(item) + 1 })}
                disabled={busy}
                onClick={() => choose(item === colors[0] ? null : item)}
                className="flex size-8 items-center justify-center rounded-full ring-offset-2 transition hover:scale-110 aria-checked:ring-2 aria-checked:ring-night/40"
                style={{ backgroundColor: item }}
              >
                {item === current && (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="size-4 text-white"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={3}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m5 12 5 5 9-10" />
                  </svg>
                )}
              </button>
            ))}
          </div>
          <Link
            href={manageHref}
            className="mt-3 flex min-h-10 items-center rounded-xl px-2 text-[0.9375rem] font-medium text-night transition hover:bg-mist-50"
          >
            {t("manage")}
          </Link>
        </div>
      )}
    </div>
  );
}
