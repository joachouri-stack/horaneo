"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { connectPhoneCalendarAction } from "@/app/(platform)/[locale]/espace/[tenantId]/actions";
import { useRouter } from "@/i18n/navigation";

/**
 * Relier l'agenda du téléphone en une touche, sans passer par une page de réglages :
 * - iPhone : le Calendrier s'ouvre et propose « S'abonner » ; ensuite chaque nouveau
 *   rendez-vous y apparaît tout seul ;
 * - Android : Google Agenda propose d'ajouter l'agenda ;
 * - ordinateur : la page « Agenda sur mon téléphone » (lien à copier).
 */
export function ConnectPhoneCalendar({
  tenantId,
  settingsHref,
  className,
  children,
}: {
  tenantId: string;
  settingsHref: string;
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("manager.agenda.phoneCalendar");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const connect = async () => {
    const agent = navigator.userAgent;
    const apple =
      /iPhone|iPad|iPod/i.test(agent) || (/Macintosh/i.test(agent) && navigator.maxTouchPoints > 1);
    const android = /android/i.test(agent);
    if (!apple && !android) return router.push(settingsHref);
    setBusy(true);
    setError(false);
    try {
      const result = await connectPhoneCalendarAction(tenantId);
      if (!result.ok || !result.data) throw new Error("connect");
      const webcal = result.data.url.replace(/^https?:\/\//, "webcal://");
      if (apple) window.location.href = webcal;
      else window.open(`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`, "_blank");
      router.refresh();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" onClick={connect} disabled={busy} aria-busy={busy} className={className}>
        {children}
      </button>
      {error && (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {t("failed")}
        </p>
      )}
    </>
  );
}
