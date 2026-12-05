"use client";

import { useTranslations } from "next-intl";
import { Fragment, useEffect, useRef, useState, useTransition } from "react";
import { askAdminAssistantAction } from "@/app/(platform)/[locale]/admin/assistant/actions";
import { ASSISTANT_MAX_CHARS, ASSISTANT_MAX_TURNS } from "@/modules/admin-assistant/limits";

type Turn = { role: "user" | "assistant"; content: string };

/** Texte de l'assistant : retours à la ligne gardés, **gras** affiché en gras (rien d'autre n'est interprété). */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
        part.startsWith("**") && part.endsWith("**") ? (
          <strong key={index} className="font-semibold text-night">
            {part.slice(2, -2)}
          </strong>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/**
 * Assistant de l'administration : bouton en bas à droite de chaque page, qui ouvre une
 * discussion. Il aide à trouver un réglage, explique une option et prépare des réponses
 * pour les clients. Rien n'est gardé : fermer la page efface la conversation.
 */
export function AdminAssistant() {
  const t = useTranslations("admin.assistant");
  const tErrors = useTranslations("errors");
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const list = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: "end" });
  }, [turns, pending]);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  const send = (text = draft) => {
    const question = text.trim().slice(0, ASSISTANT_MAX_CHARS);
    if (!question || pending) return;
    const next: Turn[] = [...turns, { role: "user", content: question }];
    setTurns(next);
    setDraft("");
    setError(null);
    startTransition(async () => {
      // Conversation envoyée : les derniers messages, en commençant par une question.
      let history = next.slice(-ASSISTANT_MAX_TURNS);
      while (history.length > 0 && history[0].role !== "user") history = history.slice(1);
      const result = await askAdminAssistantAction({ messages: history }).catch(() => null);
      if (result?.ok) setTurns((current) => [...current, { role: "assistant", content: result.reply }]);
      else setError(result ? tErrors(result.error) : t("offline"));
    });
  };

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text.replace(/\*\*/g, "")).catch(() => undefined);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="assistant-admin"
        className="fixed right-4 bottom-40 z-40 inline-flex size-12 items-center justify-center gap-2 rounded-full bg-brand font-semibold text-white shadow-[0_14px_30px_-12px_rgba(91,90,255,.8)] transition hover:-translate-y-px lg:right-6 lg:bottom-6 lg:size-auto lg:min-h-12 lg:px-5"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 9h8M8 13h5" />
        </svg>
        {/* Téléphone : le nom est lu, pas affiché (bulle ronde). */}
        <span className="sr-only lg:not-sr-only">{open ? t("close") : t("open")}</span>
      </button>

      {open && (
        <section
          id="assistant-admin"
          aria-labelledby="assistant-admin-title"
          className="fixed right-4 bottom-56 z-40 flex h-[min(36rem,calc(100dvh-18rem))] w-[min(26rem,calc(100vw-2rem))] lg:right-6 lg:h-[min(36rem,calc(100dvh-10rem))] flex-col overflow-hidden rounded-[1.4rem] border border-hairline bg-white shadow-[0_24px_60px_-20px_rgba(11,16,51,.45)] lg:bottom-24"
        >
          <header className="border-b border-hairline px-5 py-4">
            <h2 id="assistant-admin-title" className="font-display text-lg font-semibold text-night">
              {t("title")}
            </h2>
            <p className="text-sm text-ink-soft">{t("intro")}</p>
          </header>

          <ol ref={list} className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
            {turns.length === 0 && (
              <li className="space-y-2">
                <p className="text-sm text-ink-soft">{t("examplesTitle")}</p>
                <ul className="flex flex-wrap gap-2">
                  {(["example1", "example2", "example3"] as const).map((key) => (
                    <li key={key}>
                      <button
                        type="button"
                        onClick={() => send(t(key))}
                        className="rounded-full border border-hairline bg-mist-50 px-3 py-2 text-left text-sm text-night transition hover:border-accent-line"
                      >
                        {t(key)}
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            )}
            {turns.map((turn, index) => (
              <li key={index} className={turn.role === "user" ? "flex justify-end" : "space-y-1"}>
                <p
                  className={`max-w-[85%] whitespace-pre-line break-words rounded-2xl px-4 py-2.5 text-[0.95rem] leading-relaxed ${
                    turn.role === "user" ? "bg-night text-white" : "max-w-full bg-mist-50 text-ink"
                  }`}
                >
                  {turn.role === "assistant" ? <Rich text={turn.content} /> : turn.content}
                </p>
                {turn.role === "assistant" && (
                  <button
                    type="button"
                    onClick={() => copy(turn.content)}
                    className="min-h-9 px-1 text-xs font-medium text-accent underline underline-offset-4"
                  >
                    {t("copy")}
                  </button>
                )}
              </li>
            ))}
            {pending && <li className="text-sm text-ink-soft">{t("thinking")}</li>}
          </ol>

          {error && (
            <p role="alert" className="mx-4 mb-2 rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}

          <form
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
            className="flex items-end gap-2 border-t border-hairline p-3"
          >
            <label htmlFor="assistant-admin-question" className="sr-only">
              {t("label")}
            </label>
            <textarea
              id="assistant-admin-question"
              ref={input}
              value={draft}
              maxLength={ASSISTANT_MAX_CHARS}
              rows={2}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  send();
                }
              }}
              placeholder={t("placeholder")}
              className="min-h-11 flex-1 resize-none rounded-xl border border-hairline px-3 py-2 text-[1rem] text-night outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={pending || !draft.trim()}
              className="min-h-11 rounded-xl bg-night px-4 font-semibold text-white disabled:opacity-40"
            >
              {t("send")}
            </button>
          </form>
        </section>
      )}
    </>
  );
}
