import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import { memberships, messageLog, pushSubscriptions, tenants, users } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { renderMessage } from "@/modules/messages/render";
import { queueNoteReminders } from "@/modules/messages/schedule";
import { localToUtc } from "@/modules/booking/time";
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
    return { tenantId: tenant.id, businessId: business.id, timezone: tenant.timezone, as };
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

  it("le matin du jour choisi : notification sur les seuls appareils de la personne qui a écrit la note", async () => {
    const s = await setup();
    const [member] = await owner
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(eq(memberships.tenantId, s.tenantId));
    const laila = member.userId;
    // Seuls les sites en ligne reçoivent leurs rappels.
    await owner.update(tenants).set({ status: "active" }).where(eq(tenants.id, s.tenantId));
    const ines = await makeUser("ines");
    await owner
      .insert(memberships)
      .values({ tenantId: s.tenantId, businessId: s.businessId, userId: ines, role: "collaborator" });
    await owner.insert(pushSubscriptions).values([
      { userId: laila, endpoint: "https://push.example.test/laila", p256dh: "p", auth: "a" },
      { userId: ines, endpoint: "https://push.example.test/ines", p256dh: "p", auth: "a" },
    ]);
    const day = "2030-05-02";
    const due = await s.as((tx) =>
      createNote(tx, s.tenantId, { userId: laila, body: "Commander les cires chaudes", remindOn: day }),
    );
    await s.as((tx) => createNote(tx, s.tenantId, { userId: laila, body: "Demain", remindOn: "2030-05-03" }));
    const done = await s.as((tx) =>
      createNote(tx, s.tenantId, { userId: laila, body: "Fait", remindOn: day }),
    );
    await s.as((tx) => setNoteDone(tx, s.tenantId, { userId: laila, noteId: done.id, done: true }));

    // Avant l'heure : rien ; à l'heure : une seule notification, même si la tâche repasse.
    expect(await platform((tx) => queueNoteReminders(tx, localToUtc(day, "07:00", s.timezone)))).toBe(0);
    const at = localToUtc(day, "08:40", s.timezone);
    await platform((tx) => queueNoteReminders(tx, at));
    await platform((tx) => queueNoteReminders(tx, at));
    const rows = await owner
      .select()
      .from(messageLog)
      .where(and(eq(messageLog.tenantId, s.tenantId), eq(messageLog.templateKey, "manager.note_reminder")));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "push", data: { noteId: due.id, userId: laila, date: day } });

    const options = { appUrl: "https://sirine.test", productName: "Sirine", now: at };
    const rendered = await platform((tx) => renderMessage(tx, rows[0], options));
    expect(rendered).toMatchObject({ kind: "push", body: "Rappel : Commander les cires chaudes" });
    if (rendered.kind === "push") {
      expect(rendered.devices.map((device) => device.endpoint)).toEqual(["https://push.example.test/laila"]);
      expect(rendered.url).toBe(`https://sirine.test/fr/espace/${s.tenantId}/plus/notes`);
    }
    // Note faite entre-temps : plus de notification.
    await s.as((tx) => setNoteDone(tx, s.tenantId, { userId: laila, noteId: due.id, done: true }));
    expect(await platform((tx) => renderMessage(tx, rows[0], options))).toMatchObject({ kind: "skip" });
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
