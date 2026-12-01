"use client";

import { useState } from "react";

/** Comparaison sans accents ni majuscules (« reglages » trouve « Réglages »). */
const plain = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/**
 * Recherche de l'onglet « Plus » : masque les outils (`data-tool`, texte dans `data-tool-text`)
 * qui ne correspondent pas, et les rubriques (`data-tool-group`) devenues vides.
 */
export function MoreSearch({ placeholder, empty }: { placeholder: string; empty: string }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(true);

  const search = (value: string) => {
    setQuery(value);
    const words = plain(value).split(/\s+/).filter(Boolean);
    let any = false;
    document.querySelectorAll<HTMLElement>("[data-tool-group]").forEach((group) => {
      let visible = 0;
      group.querySelectorAll<HTMLElement>("[data-tool]").forEach((tool) => {
        const match = words.every((word) => plain(tool.dataset.toolText ?? "").includes(word));
        tool.hidden = !match;
        if (match) visible += 1;
      });
      group.hidden = visible === 0;
      if (visible > 0) any = true;
    });
    setFound(any);
  };

  return (
    <div className="space-y-3">
      <label className="relative block">
        <span className="sr-only">{placeholder}</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-ink-soft"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          type="search"
          value={query}
          onChange={(event) => search(event.target.value)}
          placeholder={placeholder}
          className="min-h-12 w-full rounded-2xl border border-hairline bg-white pl-12 pr-4 text-[1rem] text-night shadow-[0_1px_2px_rgba(15,24,48,.04)] outline-none transition placeholder:text-ink-soft focus:border-accent"
        />
      </label>
      {!found && (
        <p role="status" className="px-1 text-sm text-ink-soft">
          {empty}
        </p>
      )}
    </div>
  );
}
