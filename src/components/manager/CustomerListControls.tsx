"use client";

import { useEffect, useRef } from "react";
import { Link, useRouter } from "@/i18n/navigation";

type Option = { value: string; label: string; href: string; count?: number };

/**
 * Au-dessus de la liste des clients : les groupes en pastilles à toucher (avec leur nombre),
 * puis un petit menu pour l'ordre de la liste. Un choix ouvre la liste filtrée.
 */
export function CustomerListControls({
  showLabel,
  sortLabel,
  groups,
  sorts,
  group,
  sort,
}: {
  showLabel: string;
  sortLabel: string;
  groups: Option[];
  sorts: Option[];
  group: string;
  sort: string;
}) {
  const router = useRouter();
  const pills = useRef<HTMLElement>(null);
  // Groupe choisi toujours visible dans la rangée de pastilles (qui défile sur téléphone).
  useEffect(() => {
    const current = pills.current?.querySelector<HTMLElement>("[aria-current=page]");
    if (current && pills.current) pills.current.scrollLeft = current.offsetLeft - 16;
  }, [group]);
  const go = (options: Option[], value: string) => {
    const target = options.find((option) => option.value === value);
    if (target) router.push(target.href);
  };
  const select =
    "min-h-11 w-full min-w-0 rounded-xl border border-hairline bg-white px-3 text-[0.9375rem] font-medium text-night focus:border-accent focus:outline-none";
  return (
    <div className="space-y-3">
      <nav ref={pills} aria-label={showLabel} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <ul className="flex w-max gap-2 sm:w-auto sm:flex-wrap">
          {groups.map((option) => (
            <li key={option.value}>
              <Link
                href={option.href}
                aria-current={option.value === group ? "page" : undefined}
                className="group inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full border border-hairline bg-white px-4 text-[0.9375rem] font-medium text-night transition hover:border-accent-line aria-[current=page]:border-night aria-[current=page]:bg-night aria-[current=page]:text-white"
              >
                {option.label}
                {option.count !== undefined && (
                  <span className="rounded-full bg-mist-50 px-2 py-px text-[0.8125rem] font-semibold tabular-nums text-ink-soft group-aria-[current=page]:bg-white/15 group-aria-[current=page]:text-white">
                    {option.count}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <label className="flex items-center gap-2">
        <span className="text-sm text-ink-soft">{sortLabel}</span>
        <select
          value={sort}
          onChange={(event) => go(sorts, event.target.value)}
          className={`${select} w-auto`}
        >
          {sorts.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
