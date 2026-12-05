"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { AGENDA_ZOOM_COOKIE, AGENDA_ZOOMS, type AgendaZoom as Zoom } from "@/lib/manager/agenda-zoom";

/** Durée de conservation du choix (un an). */
const MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/** Choix de la taille des créneaux de l'agenda (15 min, 30 min, 1 h), gardé sur l'appareil. */
export function AgendaZoom({
  value,
  label,
  options,
}: {
  value: Zoom;
  label: string;
  /** Libellé de chaque taille, dans l'ordre de AGENDA_ZOOMS. */
  options: Record<Zoom, string>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <label className="relative flex items-center">
      <span className="sr-only">{label}</span>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="pointer-events-none absolute left-3 h-4 w-4 text-ink-soft"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2" />
      </svg>
      <select
        value={value}
        disabled={pending}
        title={label}
        onChange={(event) => {
          document.cookie = `${AGENDA_ZOOM_COOKIE}=${event.target.value}; path=/; max-age=${MAX_AGE_SECONDS}; samesite=lax`;
          startTransition(() => router.refresh());
        }}
        className="min-h-11 appearance-none rounded-xl border border-hairline bg-white py-0 pl-9 pr-8 text-[0.9375rem] font-medium text-night transition hover:border-accent-line focus:border-accent focus:outline-none disabled:opacity-60"
      >
        {(Object.keys(AGENDA_ZOOMS) as unknown as Zoom[]).map((minutes) => (
          <option key={minutes} value={minutes}>
            {options[minutes]}
          </option>
        ))}
      </select>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="pointer-events-none absolute right-2.5 h-4 w-4 text-ink-soft"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </label>
  );
}
