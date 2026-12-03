import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { TEXT_LIMITS } from "@/config/text-limits";
import type { Transaction } from "@/db/client";
import { managerNotes } from "@/db/schema";
import { AppError } from "@/modules/errors";

/**
 * Notes et rappels de l'espace gérante. Chaque note n'est lue et modifiée que par la
 * personne qui l'a écrite (gérante ou collaborateur), dans son entreprise (RLS).
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const noteInput = z.object({
  body: z.string().trim().min(1).max(TEXT_LIMITS.managerNote),
  /** Jour du rappel (AAAA-MM-JJ) ; vide : pas de rappel. */
  remindOn: z
    .string()
    .trim()
    .transform((value) => value || null)
    .pipe(z.string().regex(DAY).nullable()),
});

export type ManagerNote = typeof managerNotes.$inferSelect;

/** Notes de la personne : à faire d'abord (rappel le plus proche en tête), puis faites. */
export async function listNotes(tx: Transaction, tenantId: string, userId: string) {
  return tx
    .select()
    .from(managerNotes)
    .where(and(eq(managerNotes.tenantId, tenantId), eq(managerNotes.userId, userId)))
    .orderBy(
      asc(managerNotes.isDone),
      sql`${managerNotes.remindOn} asc nulls last`,
      desc(managerNotes.updatedAt),
    );
}

export async function createNote(
  tx: Transaction,
  tenantId: string,
  input: z.input<typeof noteInput> & { userId: string },
) {
  const { body, remindOn } = noteInput.parse(input);
  const [note] = await tx
    .insert(managerNotes)
    .values({ tenantId, userId: input.userId, body, remindOn })
    .returning();
  return note;
}

/** Note de la personne, ou erreur « introuvable » (jamais celle d'une autre). */
function own(tenantId: string, userId: string, noteId: string) {
  return and(
    eq(managerNotes.tenantId, tenantId),
    eq(managerNotes.userId, userId),
    eq(managerNotes.id, noteId),
  );
}

export async function updateNote(
  tx: Transaction,
  tenantId: string,
  input: z.input<typeof noteInput> & { userId: string; noteId: string },
) {
  const { body, remindOn } = noteInput.parse(input);
  const [note] = await tx
    .update(managerNotes)
    .set({ body, remindOn, updatedAt: new Date() })
    .where(own(tenantId, input.userId, input.noteId))
    .returning();
  if (!note) throw new AppError("not_found");
  return note;
}

export async function setNoteDone(
  tx: Transaction,
  tenantId: string,
  input: { userId: string; noteId: string; done: boolean },
) {
  const [note] = await tx
    .update(managerNotes)
    .set({ isDone: input.done, updatedAt: new Date() })
    .where(own(tenantId, input.userId, input.noteId))
    .returning({ id: managerNotes.id });
  if (!note) throw new AppError("not_found");
}

export async function deleteNote(
  tx: Transaction,
  tenantId: string,
  input: { userId: string; noteId: string },
) {
  const [note] = await tx
    .delete(managerNotes)
    .where(own(tenantId, input.userId, input.noteId))
    .returning({ id: managerNotes.id });
  if (!note) throw new AppError("not_found");
}

/** Notes à faire dont le rappel est arrivé (aujourd'hui ou passé), pour l'accueil de l'espace. */
export async function dueNotesCount(tx: Transaction, tenantId: string, userId: string, today: string) {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(managerNotes)
    .where(
      and(
        eq(managerNotes.tenantId, tenantId),
        eq(managerNotes.userId, userId),
        eq(managerNotes.isDone, false),
        sql`${managerNotes.remindOn} <= ${today}`,
      ),
    );
  return row?.count ?? 0;
}

/**
 * Rappels à montrer en haut de l'agenda : notes à faire dont le jour de rappel tombe dans la
 * période affichée (jour, semaine ou mois), plus celles en retard si la période contient
 * aujourd'hui. Les plus anciennes d'abord.
 */
export async function agendaReminders(
  tx: Transaction,
  tenantId: string,
  userId: string,
  range: { from: string; to: string; today: string },
) {
  const { from, to, today } = range;
  const withToday = from <= today && today <= to;
  return tx
    .select()
    .from(managerNotes)
    .where(
      and(
        eq(managerNotes.tenantId, tenantId),
        eq(managerNotes.userId, userId),
        eq(managerNotes.isDone, false),
        isNotNull(managerNotes.remindOn),
        withToday
          ? sql`${managerNotes.remindOn} <= ${to}`
          : sql`${managerNotes.remindOn} between ${from} and ${to}`,
      ),
    )
    .orderBy(asc(managerNotes.remindOn), asc(managerNotes.createdAt))
    .limit(20);
}
