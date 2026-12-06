import type { Interval } from "./slots";
import { addMinutes } from "./time";

/**
 * Temps de pose (ex. coloration) : pendant la pose, le membre est libre pour une autre cliente.
 * Calculs purs, sans base.
 */

/** Pose d'un rendez-vous : minutes après son début, et durée. */
export type Pose = { startMinutes: number; minutes: number };

type PoseService = {
  durationMinutes: number;
  processingStartMinutes: number | null;
  processingMinutes: number;
};

/**
 * Pose d'une suite de prestations faites par le même membre : celle de la première prestation
 * qui en a une (une seule fenêtre libre par rendez-vous), décalée des prestations d'avant.
 */
export function poseOf(services: PoseService[]): Pose | null {
  let offset = 0;
  for (const service of services) {
    if (service.processingMinutes && service.processingStartMinutes != null)
      return { startMinutes: offset + service.processingStartMinutes, minutes: service.processingMinutes };
    offset += service.durationMinutes;
  }
  return null;
}

/** Fenêtre libre du rendez-vous (colonnes gap_starts_at / gap_ends_at). */
export function gapOf(start: Date, pose: Pose | null) {
  return pose
    ? {
        gapStartsAt: addMinutes(start, pose.startMinutes),
        gapEndsAt: addMinutes(start, pose.startMinutes + pose.minutes),
      }
    : { gapStartsAt: null, gapEndsAt: null };
}

/** Moments où le membre est occupé : tout le rendez-vous, sauf la pose. */
export function occupied(start: Date, blockEnd: Date, pose?: Pose | null): Interval[] {
  if (!pose) return [{ start, end: blockEnd }];
  return [
    { start, end: addMinutes(start, pose.startMinutes) },
    { start: addMinutes(start, pose.startMinutes + pose.minutes), end: blockEnd },
  ];
}

/** Occupation d'un rendez-vous enregistré (avec ou sans fenêtre libre). */
export function occupiedByRow(row: {
  start: Date;
  end: Date;
  gapStartsAt: Date | null;
  gapEndsAt: Date | null;
}): Interval[] {
  if (!row.gapStartsAt || !row.gapEndsAt) return [{ start: row.start, end: row.end }];
  return [
    { start: row.start, end: row.gapStartsAt },
    { start: row.gapEndsAt, end: row.end },
  ];
}
