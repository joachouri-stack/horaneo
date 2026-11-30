"use client";

import type { ReactNode } from "react";

/**
 * « Ajouter à mon agenda » qui marche aussi depuis l'espace pro installé sur l'écran d'accueil
 * (où un fichier d'agenda téléchargé est ignoré) :
 * - Android : ouvre directement l'application d'agenda sur un nouvel événement prérempli ;
 * - iPhone et ordinateur : ouvre le fichier d'agenda hors de l'application (Safari), qui propose
 *   aussitôt de l'ajouter au Calendrier.
 */
export function AddToCalendar({
  icsHref,
  title,
  description,
  start,
  end,
  className,
  children,
}: {
  icsHref: string;
  title: string;
  description: string;
  /** Début et fin (millisecondes depuis 1970). */
  start: number;
  end: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={icsHref}
      target="_blank"
      rel="noopener"
      className={className}
      onClick={(event) => {
        if (!/android/i.test(navigator.userAgent)) return;
        event.preventDefault();
        const extras = [
          "action=android.intent.action.INSERT",
          "type=vnd.android.cursor.item/event",
          `l.beginTime=${start}`,
          `l.endTime=${end}`,
          `S.title=${encodeURIComponent(title)}`,
          `S.description=${encodeURIComponent(description)}`,
        ];
        window.location.href = `intent:#Intent;${extras.join(";")};end`;
      }}
    >
      {children}
    </a>
  );
}
