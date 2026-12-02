import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import { users } from "@/db/schema";
import { AppError } from "@/modules/errors";
import {
  createNote,
  deleteNote,
  dueNotesCount,
  listNotes,
  setNoteDone,
  updateNote,
} from "@/modules/notes/notes";
import { createTenant } from "@/modules/tenants/create";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** Notes et rappels de l'espace gérante : chacun ne voit et ne change que les siennes. */
describe.skipIf(!hasTestDatabase)("notes et rappels de l'espace gérante", () => {
  let owner: TestDb;
  let app: TestDb;
  let n = 0;

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
  });
  afterAll(async () => {
    await app?.$client.end();
    await owner?.$client.end();
  });

  const platform = <T>(fn: (tx: Transaction) => Promise<T>) => withPlatform(fn, app);
  async function errorCode(promise: Promise<unknown>) {
    try {
      await promise;
      return null;
    } catch (error) {
      if (error instanceof AppError) return error.code;
      if (error instanceof ZodError) return "invalid";
      return String(error);
    }
  }
  const makeUser = async (label: string) => {
    const [user] = await owner
      .insert(users)
      .values({ email: `${label}-${Date.now().toString(36)}-${n}@example.com`, name: label })
      .returning();
    return user.id;
  };
  async function setup() {
    n += 1;
    const slug = `notes-${n}-${Date.now().toString(36)}`;
    const { tenant, business } = await platform((tx) =>
      createTenant(tx, { name: `Institut ${n}`, slug, planCode: "pro", managerEmail: `${slug}@example.com` }),
    );
    const as = <T>(fn: (tx: Transaction) => Promise<T>) => withTenant(tenant.id, fn, app, business.id);
    return { tenantId: tenant.id, as };
  }

  it("écrire, lister (à faire d'abord, rappel le plus proche en tête), modifier, faire, supprimer", async () => {
    const s = await setup();
    const laila = await makeUser("laila");
    const later = await s.as((tx) =>
      createNote(tx, s.tenantId, { userId: laila, body: "Commander les cires", remindOn: "2030-05-10" }),
    );
    const soon = await s.as((tx) =>
      createNote(tx, s.tenantId, { userId: laila, body: "Rappeler Mme Martin", remindOn: "2030-05-02" }),
    );
    const free = await s.as((tx) =>
      createNote(tx, s.tenantId, { userId: laila, body: "Idée : soin d'été", remindOn: "" }),
    );
    expect(free.remindOn).toBeNull();
    expect((await s.as((tx) => listNotes(tx, s.tenantId, laila))).map((note) => note.id)).toEqual([
      soon.id,
      later.id,
      free.id,
    ]);

    await s.as((tx) => setNoteDone(tx, s.tenantId, { userId: laila, noteId: soon.id, done: true }));
    const updated = await s.as((tx) =>
      updateNote(tx, s.tenantId, {
        userId: laila,
        noteId: later.id,
        body: "Commander les cires chaudes",
        remindOn: "",
      }),
    );
    expect(updated).toMatchObject({ body: "Commander les cires chaudes", remindOn: null });
    const list = await s.as((tx) => listNotes(tx, s.tenantId, laila));
    expect(list.at(-1)).toMatchObject({ id: soon.id, isDone: true });

    await s.as((tx) => deleteNote(tx, s.tenantId, { userId: laila, noteId: free.id }));
    expect(await s.as((tx) => listNotes(tx, s.tenantId, laila))).toHaveLength(2);
  });

  it("rappels arrivés : compte les notes à faire dont le jour est atteint", async () => {
    const s = await setup();
    const laila = await makeUser("laila");
    await s.as((tx) => createNote(tx, s.tenantId, { userId: laila, body: "Passé", remindOn: "2030-05-01" }));
    await s.as((tx) =>
      createNote(tx, s.tenantId, { userId: laila, body: "Aujourd'hui", remindOn: "2030-05-02" }),
    );
    await s.as((tx) => createNote(tx, s.tenantId, { userId: laila, body: "Demain", remindOn: "2030-05-03" }));
    const done = await s.as((tx) =>
      createNote(tx, s.tenantId, { userId: laila, body: "Fait", remindOn: "2030-05-01" }),
    );
    await s.as((tx) => setNoteDone(tx, s.tenantId, { userId: laila, noteId: done.id, done: true }));
    expect(await s.as((tx) => dueNotesCount(tx, s.tenantId, laila, "2030-05-02"))).toBe(2);
  });

  it("chacun ses notes : une autre personne ne les voit pas et ne peut ni les changer ni les supprimer", async () => {
    const s = await setup();
    const laila = await makeUser("laila");
    const ines = await makeUser("ines");
    const note = await s.as((tx) =>
      createNote(tx, s.tenantId, { userId: laila, body: "Privé", remindOn: "" }),
    );
    expect(await s.as((tx) => listNotes(tx, s.tenantId, ines))).toEqual([]);
    expect(
      await errorCode(
        s.as((tx) => updateNote(tx, s.tenantId, { userId: ines, noteId: note.id, body: "x", remindOn: "" })),
      ),
    ).toBe("not_found");
    expect(await errorCode(s.as((tx) => deleteNote(tx, s.tenantId, { userId: ines, noteId: note.id })))).toBe(
      "not_found",
    );
    // Autre établissement : rien, même avec l'identifiant de la note.
    const other = await setup();
    expect(await other.as((tx) => listNotes(tx, other.tenantId, laila))).toEqual([]);
    expect(
      await errorCode(
        other.as((tx) => setNoteDone(tx, other.tenantId, { userId: laila, noteId: note.id, done: true })),
      ),
    ).toBe("not_found");
  });

  it("note vide, trop longue ou date mal écrite : refusée", async () => {
    const s = await setup();
    const laila = await makeUser("laila");
    for (const input of [
      { body: "   ", remindOn: "" },
      { body: "x".repeat(2001), remindOn: "" },
      { body: "ok", remindOn: "02/05/2030" },
    ])
      expect(await errorCode(s.as((tx) => createNote(tx, s.tenantId, { userId: laila, ...input })))).toBe(
        "invalid",
      );
  });
});
