"use client";

import { useEffect, useState } from "react";
import { Link } from "@/i18n/navigation";

const DISMISS_KEY = "sms-option-reminder-dismissed-until";
const DISMISS_DAYS = 30;

/**
 * Petite carte de l'écran « Aujourd'hui » : tant que l'option « Rappels par SMS »
 * n'est pas active, elle invite la gérante à l'activer (page Abonnement).
 * « Plus tard » la cache 30 jours sur cet appareil.
 */
export function SmsOptionReminder({
  href,
  labels,
}: {
  href: string;
  labels: { title: string; text: string; action: string; later: string };
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let dismissed = false;
    try {
      dismissed = Number(localStorage.getItem(DISMISS_KEY) ?? 0) > Date.now();
    } catch {
      // Stockage indisponible (navigation privée) : la carte s'affiche quand même.
    }
    // Lu après le premier rendu (le stockage n'existe pas côté serveur).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!dismissed) setVisible(true);
  }, []);

  if (!visible) return null;

  const later = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now() + DISMISS_DAYS * 24 * 3600 * 1000));
    } catch {
      // Sans stockage, la carte reviendra à la prochaine visite.
    }
    setVisible(false);
  };

  return (
    <aside
      aria-labelledby="rappel-option-sms"
      className="flex items-start gap-3 rounded-[var(--radius-card)] border-2 border-accent-line bg-white p-4"
    >
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-strong"
      >
        <svg
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      </span>
      <div className="min-w-0 flex-1">
        <h2 id="rappel-option-sms" className="font-semibold text-night">
          {labels.title}
        </h2>
        <p className="mt-0.5 text-sm text-ink/80">{labels.text}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4">
          <Link
            href={href}
            className="inline-flex min-h-11 items-center font-semibold text-accent underline underline-offset-4"
          >
            {labels.action} →
          </Link>
          <button
            type="button"
            onClick={later}
            className="inline-flex min-h-11 items-center text-sm text-ink/70 underline"
          >
            {labels.later}
          </button>
        </div>
      </div>
    </aside>
  );
}
