"use server";

import { z } from "zod";
import type { ActionResult } from "@/lib/actions/result";
import { form } from "@/lib/admin/mutation";
import { managerMutation } from "@/lib/manager/access";
import { createNote, deleteNote, setNoteDone, updateNote } from "@/modules/notes/notes";

/** Notes et rappels : chaque personne de l'équipe gère les siennes (partie « agenda », ouverte à tous). */
type Previous = ActionResult<unknown> | null;
const uuid = z.uuid();
const tenantIdOf = (data: FormData) => uuid.parse(form.text(data, "tenantId"));
const noteIdOf = (data: FormData) => uuid.parse(form.text(data, "noteId"));
const fields = (data: FormData) => ({ body: form.text(data, "body"), remindOn: form.text(data, "remindOn") });

export async function createNoteAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "agenda", "note.created", async (tx, { userId }) => {
    await createNote(tx, tenantId, { userId, ...fields(data) });
  });
}

export async function updateNoteAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "agenda", "note.updated", async (tx, { userId }) => {
    await updateNote(tx, tenantId, { userId, noteId: noteIdOf(data), ...fields(data) });
  });
}

export async function setNoteDoneAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "agenda", "note.done", async (tx, { userId }) => {
    await setNoteDone(tx, tenantId, {
      userId,
      noteId: noteIdOf(data),
      done: form.text(data, "done") === "1",
    });
  });
}

export async function deleteNoteAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "agenda", "note.deleted", async (tx, { userId }) => {
    await deleteNote(tx, tenantId, { userId, noteId: noteIdOf(data) });
  });
}
