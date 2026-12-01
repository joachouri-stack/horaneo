"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { sameName } from "@/modules/site/menu-names";

export type MenuEditorItem = {
  key: string;
  /** Nom par défaut (celui du site si la gérante ne le change pas). */
  defaultLabel: string;
  /** Nom choisi par la gérante (vide : nom par défaut). */
  label: string;
  visible: boolean;
  /** Catégorie de prestations : son identifiant (son interrupteur « dans le menu »). */
  categoryId?: string;
  /** Mes rendez-vous, Espace professionnel : toujours en fin de menu. */
  last?: boolean;
  /** Où mène le lien, affiché sous son nom. */
  kind?: "business" | "category" | "training" | "page" | "link";
  /** Page encore vide : pas visible sur le site tant qu'elle n'est pas écrite. */
  empty?: boolean;
  /** Bloc de « Mon site » où se modifie la page (ex. « À propos »). */
  editHref?: string;
};

function Arrow({ d }: { d: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}

/** Sous le nom d'un lien : où il mène, et pour « À propos », le lien pour écrire la page. */
function Destination({ item }: { item: MenuEditorItem }) {
  const t = useTranslations("manager.site.editor.menu");
  if (!item.kind && !item.editHref) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 px-2 pb-1 text-[0.8125rem] text-ink-soft">
      {item.kind && (
        <span>
          {t(`kind.${item.kind}`)}
          {item.label && item.label !== item.defaultLabel ? ` · ${item.defaultLabel}` : ""}
        </span>
      )}
      {item.empty && (
        <span className="rounded-full bg-[#fdf3e2] px-2 py-px font-medium text-[#8a5212]">
          {t("emptyPage")}
        </span>
      )}
      {item.editHref && (
        <a href={item.editHref} className="font-medium text-accent underline">
          {item.empty ? t("writePage") : t("editPage")}
        </a>
      )}
    </span>
  );
}

/**
 * Menu principal du site : en haut, les liens du menu dans leur ordre (renommer, monter,
 * descendre, retirer) ; en dessous, les autres liens possibles, à ajouter d'un toucher.
 * Tous les liens sont envoyés dans l'ordre affiché.
 */
export function MenuEditor({ items: initial }: { items: MenuEditorItem[] }) {
  const t = useTranslations("manager.site.editor.menu");
  const [items, setItems] = useState(initial);
  const shown = items.filter((item) => item.visible);
  const movable = shown.filter((item) => !item.last);
  const others = items.filter((item) => !item.visible);
  /** Nom changé qui reprend celui d'un autre lien : refusé (deux liens du même nom). */
  const duplicate = (item: MenuEditorItem) =>
    Boolean(item.label.trim()) &&
    items.some(
      (other) =>
        other.key !== item.key &&
        [other.defaultLabel, other.label].some((name) => name && sameName(name) === sameName(item.label)),
    );

  const patch = (key: string, change: Partial<MenuEditorItem>) =>
    setItems((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)));

  /** Échange un lien avec son voisin parmi les liens affichés (hors liens de fin). */
  const move = (key: string, delta: -1 | 1) =>
    setItems((list) => {
      const visible = list.filter((item) => item.visible && !item.last);
      const index = visible.findIndex((item) => item.key === key);
      const neighbour = visible[index + delta];
      if (!neighbour) return list;
      const a = list.findIndex((item) => item.key === key);
      const b = list.findIndex((item) => item.key === neighbour.key);
      const next = [...list];
      [next[a], next[b]] = [next[b], next[a]];
      return next;
    });

  /** Ajouter un lien : il se place à la fin du menu (avant Mes rendez-vous et l'espace pro). */
  const add = (key: string) =>
    setItems((list) => {
      const item = list.find((entry) => entry.key === key)!;
      const rest = list.filter((entry) => entry.key !== key);
      const lastVisible = rest.reduce(
        (found, entry, index) => (entry.visible && !entry.last ? index : found),
        -1,
      );
      rest.splice(lastVisible + 1, 0, { ...item, visible: true });
      return rest;
    });

  const arrow =
    "flex size-9 items-center justify-center rounded-lg text-ink-soft transition hover:bg-mist-50 hover:text-night disabled:opacity-25 disabled:hover:bg-transparent";

  return (
    <div className="space-y-5">
      {/* Champs envoyés : tous les liens, dans l'ordre affiché. */}
      {items.map((item) => (
        <span key={item.key} hidden>
          <input type="hidden" name="order" value={item.key} />
          <input type="hidden" name={`label:${item.key}`} value={item.label} />
          {item.categoryId && <input type="hidden" name="categoryIds" value={item.categoryId} />}
          {item.visible && (
            <input
              type="hidden"
              name={item.categoryId ? "inMenu" : "shown"}
              value={item.categoryId ?? item.key}
            />
          )}
        </span>
      ))}

      <section aria-labelledby="menu-shown" className="space-y-2">
        <h3 id="menu-shown" className="font-medium text-night">
          {t("inMenu")}
        </h3>
        {shown.length === 0 ? (
          <p className="text-sm text-ink-soft">{t("emptyMenu")}</p>
        ) : (
          <ol className="divide-y divide-hairline rounded-xl border border-navy/10 bg-white">
            {shown.map((item) => {
              const position = movable.findIndex((entry) => entry.key === item.key);
              const name = item.label || item.defaultLabel;
              const clash = duplicate(item);
              return (
                <li key={item.key} className="flex items-center gap-1 px-2 py-1.5">
                  {item.last ? (
                    <span className="w-[4.5rem] shrink-0" aria-hidden="true" />
                  ) : (
                    <span className="flex shrink-0">
                      <button
                        type="button"
                        onClick={() => move(item.key, -1)}
                        disabled={position === 0}
                        aria-label={t("moveUp", { name })}
                        className={arrow}
                      >
                        <Arrow d="m6 15 6-6 6 6" />
                      </button>
                      <button
                        type="button"
                        onClick={() => move(item.key, 1)}
                        disabled={position === movable.length - 1}
                        aria-label={t("moveDown", { name })}
                        className={arrow}
                      >
                        <Arrow d="m6 9 6 6 6-6" />
                      </button>
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    {/* Nom du lien : vide, le nom par défaut s'affiche sur le site. */}
                    <input
                      type="text"
                      value={item.label}
                      placeholder={item.defaultLabel}
                      maxLength={40}
                      aria-label={t("rename", { name: item.defaultLabel })}
                      aria-invalid={clash || undefined}
                      ref={(input) => input?.setCustomValidity(clash ? t("duplicateName", { name }) : "")}
                      onChange={(event) => patch(item.key, { label: event.target.value })}
                      className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-[1rem] font-medium text-night outline-none transition placeholder:text-night hover:border-hairline focus:border-accent focus:bg-white focus:placeholder:text-ink/40"
                    />
                    {clash && (
                      <span role="alert" className="block px-2 pb-1 text-[0.8125rem] font-medium text-danger">
                        {t("duplicateName", { name })}
                      </span>
                    )}
                    <Destination item={item} />
                  </span>
                  <button
                    type="button"
                    onClick={() => patch(item.key, { visible: false })}
                    aria-label={t("remove", { name })}
                    title={t("remove", { name })}
                    className="flex size-10 shrink-0 items-center justify-center rounded-full text-xl text-ink-soft transition hover:bg-danger-soft hover:text-danger"
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {others.length > 0 && (
        <section aria-labelledby="menu-others" className="space-y-2">
          <h3 id="menu-others" className="font-medium text-night">
            {t("addTitle")}
          </h3>
          <ul className="flex flex-wrap gap-2">
            {others.map((item) => (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => add(item.key)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-dashed border-accent-line bg-white px-4 text-[0.9375rem] text-night transition hover:border-accent hover:text-accent"
                >
                  <span aria-hidden="true" className="text-accent">
                    +
                  </span>
                  {item.label || item.defaultLabel}
                  {item.kind && (
                    <span className="text-[0.8125rem] text-ink-soft">· {t(`kind.${item.kind}`)}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
