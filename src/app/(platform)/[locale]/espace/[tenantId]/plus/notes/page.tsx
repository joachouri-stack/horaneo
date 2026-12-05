import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, TextArea, TextField } from "@/components/admin/fields";
import { ui } from "@/components/ui/styles";
import { NOTE_REMINDER_TIME } from "@/config/defaults";
import { TEXT_LIMITS } from "@/config/text-limits";
import { managerPage } from "@/lib/manager/page";
import { utcToLocal } from "@/modules/booking/time";
import { listNotes, type ManagerNote } from "@/modules/notes/notes";
import { createNoteAction, deleteNoteAction, setNoteDoneAction, updateNoteAction } from "./actions";

/**
 * Notes et rappels de la personne connectée (gérante ou collaborateur) : écrire une note,
 * avec un jour de rappel si besoin, la marquer faite, la modifier, la supprimer, ou la
 * partager par e-mail ou WhatsApp (l'application de la personne s'ouvre, rien n'est envoyé ici).
 */
export default async function NotesPage({ params }: PageProps<"/[locale]/espace/[tenantId]/plus/notes">) {
  const page = await managerPage(params, "agenda");
  const [t, tCommon] = await Promise.all([getTranslations("manager.notes"), getTranslations("common")]);
  const [reminderHours, reminderMinutes] = NOTE_REMINDER_TIME.split(":");
  const reminderTime = tCommon("clock", { hours: Number(reminderHours), minutes: reminderMinutes });
  const notes = await page.db((tx) => listNotes(tx, page.tenantId, page.userId));
  const today = utcToLocal(new Date(), page.tenant.timezone).date;
  const businessName = page.multiBusiness ? page.business.name : page.tenant.name;
  const day = (value: string) => page.fmt.short(new Date(`${value}T12:00:00Z`));
  const todo = notes.filter((note) => !note.isDone);
  const done = notes.filter((note) => note.isDone);

  /** Texte partagé : la note, puis le jour du rappel s'il y en a un. */
  const shareText = (note: ManagerNote) =>
    note.remindOn ? `${note.body}\n\n${t("share.remindOn", { date: day(note.remindOn) })}` : note.body;

  const badge = (note: ManagerNote) => {
    if (!note.remindOn || note.isDone) return null;
    const [label, tone] =
      note.remindOn < today
        ? [t("badge.overdue", { date: day(note.remindOn) }), "bg-danger-soft text-danger"]
        : note.remindOn === today
          ? [t("badge.today"), "bg-[#fdf1e0] text-[#8a5212]"]
          : [t("badge.on", { date: day(note.remindOn) }), "bg-[#e8ebfa] text-[#3a4bb8]"];
    return (
      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{label}</span>
    );
  };

  const item = (note: ManagerNote) => {
    const text = shareText(note);
    const subject = t("share.subject", { business: businessName });
    const link =
      "inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-hairline bg-white px-3 text-sm font-medium text-night transition hover:border-accent-line";
    return (
      <li key={note.id} className={`${ui.card} space-y-3`}>
        <div className="flex flex-wrap items-center gap-2">{badge(note)}</div>
        <p
          className={`whitespace-pre-line break-words ${note.isDone ? "text-ink-soft line-through" : "text-night"}`}
        >
          {note.body}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <ActionForm
            action={setNoteDoneAction}
            submitLabel={note.isDone ? t("undo") : t("done")}
            variant="secondary"
            className=""
          >
            <Hidden values={{ tenantId: page.tenantId, noteId: note.id, done: note.isDone ? "0" : "1" }} />
          </ActionForm>
          {/* Partage : ouvre la messagerie ou WhatsApp de la personne, avec la note déjà écrite. */}
          <a
            href={`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`}
            className={link}
          >
            {t("share.email")}
          </a>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(text)}`}
            target="_blank"
            rel="noopener noreferrer"
            className={link}
          >
            {t("share.whatsapp")}
          </a>
        </div>
        <details className="group">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center text-sm font-medium text-accent underline underline-offset-4 [&::-webkit-details-marker]:hidden">
            {t("edit")}
          </summary>
          <div className="mt-3 space-y-4">
            <ActionForm action={updateNoteAction} submitLabel={t("save")}>
              <Hidden values={{ tenantId: page.tenantId, noteId: note.id }} />
              <TextArea
                id={`note-${note.id}`}
                name="body"
                label={t("form.body")}
                defaultValue={note.body}
                maxLength={TEXT_LIMITS.managerNote}
                rows={4}
                required
              />
              <TextField
                id={`note-${note.id}-remind`}
                name="remindOn"
                type="date"
                label={t("form.remindOn")}
                hint={t("form.remindOnHint", { time: reminderTime })}
                defaultValue={note.remindOn}
              />
            </ActionForm>
            <ActionForm
              action={deleteNoteAction}
              submitLabel={t("delete")}
              confirm={t("deleteConfirm")}
              variant="danger"
              className=""
            >
              <Hidden values={{ tenantId: page.tenantId, noteId: note.id }} />
            </ActionForm>
          </div>
        </details>
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("title")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("intro")}</p>
      </div>

      <section aria-labelledby="nouvelle-note" className={ui.card}>
        <h2 id="nouvelle-note" className="mb-3 text-lg font-semibold text-night">
          {t("form.title")}
        </h2>
        <ActionForm action={createNoteAction} submitLabel={t("form.submit")} resetOnSuccess>
          <Hidden values={{ tenantId: page.tenantId }} />
          <TextArea
            name="body"
            label={t("form.body")}
            hint={t("form.bodyHint")}
            maxLength={TEXT_LIMITS.managerNote}
            rows={4}
            required
          />
          <TextField
            name="remindOn"
            type="date"
            label={t("form.remindOn")}
            hint={t("form.remindOnHint", { time: reminderTime })}
          />
        </ActionForm>
      </section>

      <section aria-labelledby="notes-a-faire" className="space-y-3">
        <h2 id="notes-a-faire" className="text-lg font-semibold text-night">
          {t("todo", { count: todo.length })}
        </h2>
        {todo.length === 0 ? (
          <p className="text-ink-soft">{t("empty")}</p>
        ) : (
          <ul className="space-y-3">{todo.map(item)}</ul>
        )}
      </section>

      {done.length > 0 && (
        <details className="group space-y-3">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center text-lg font-semibold text-night [&::-webkit-details-marker]:hidden">
            {t("doneTitle", { count: done.length })}
          </summary>
          <ul className="mt-3 space-y-3">{done.map(item)}</ul>
        </details>
      )}
    </div>
  );
}
