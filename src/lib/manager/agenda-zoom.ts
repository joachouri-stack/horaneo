/**
 * Zoom de l'agenda (vues jour et semaine) : taille d'un créneau cliquable, et hauteur d'une
 * heure à l'écran qui va avec. Choix gardé sur l'appareil (cookie), repris à chaque ouverture.
 */
export const AGENDA_ZOOM_COOKIE = "agenda_zoom";

/** Minutes d'un créneau → pixels par heure. */
export const AGENDA_ZOOMS = { 15: 120, 30: 72, 60: 48 } as const;

export type AgendaZoom = keyof typeof AGENDA_ZOOMS;

export const DEFAULT_AGENDA_ZOOM: AgendaZoom = 30;

export function parseAgendaZoom(value: string | undefined): AgendaZoom {
  const minutes = Number(value);
  return minutes in AGENDA_ZOOMS ? (minutes as AgendaZoom) : DEFAULT_AGENDA_ZOOM;
}
