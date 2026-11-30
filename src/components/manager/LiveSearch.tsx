"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { ui } from "@/components/ui/styles";
import { usePathname, useRouter } from "@/i18n/navigation";

/**
 * Recherche qui se met à jour pendant la frappe (après une courte pause), sans avoir à
 * toucher la loupe : l'adresse de la page reçoit `q`, les autres réglages (groupe, tri) restent.
 * La loupe et la touche « Rechercher » du clavier marchent toujours.
 */
export function LiveSearch({
  defaultValue,
  placeholder,
  buttonLabel,
  pageParam = "n",
  className = "flex gap-2 lg:w-96",
}: {
  defaultValue: string;
  placeholder: string;
  buttonLabel: string;
  /** Paramètre de page de la liste, remis à zéro à chaque nouvelle recherche. */
  pageParam?: string;
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [value, setValue] = useState(defaultValue);
  // Recherche effacée ailleurs (lien « Effacer la recherche », import…) : la case se vide aussi.
  const urlQuery = params.get("q") ?? "";
  const [seenQuery, setSeenQuery] = useState(urlQuery);
  const [pushedQuery, setPushedQuery] = useState(urlQuery);
  if (urlQuery !== seenQuery) {
    setSeenQuery(urlQuery);
    // Recherche effacée ailleurs. Une adresse changée par la frappe ne touche pas à la case :
    // la personne tape peut-être encore.
    if (!urlQuery && pushedQuery) {
      setPushedQuery("");
      setValue("");
    }
  }
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const go = (text: string) => {
    const next = new URLSearchParams(params.toString());
    const q = text.trim();
    setPushedQuery(q);
    if (q) next.set("q", q);
    else next.delete("q");
    // Nouvelle recherche : on repart du début de la liste.
    next.delete(pageParam);
    const query = next.toString();
    startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
  };

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return (
    <form
      role="search"
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        if (timer.current) clearTimeout(timer.current);
        go(value);
      }}
    >
      <label htmlFor="q" className="sr-only">
        {placeholder}
      </label>
      <input
        id="q"
        name="q"
        type="search"
        value={value}
        autoComplete="off"
        onChange={(event) => {
          const text = event.target.value;
          setValue(text);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => go(text), 300);
        }}
        placeholder={placeholder}
        className={`${ui.input} min-w-0 flex-1`}
        aria-busy={pending}
      />
      <button
        type="submit"
        aria-label={buttonLabel}
        className="inline-flex min-h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand text-white transition"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={`size-5 ${pending ? "animate-pulse" : ""}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <circle cx="11" cy="11" r="6.5" />
          <path d="m20 20-4.2-4.2" />
        </svg>
      </button>
    </form>
  );
}
