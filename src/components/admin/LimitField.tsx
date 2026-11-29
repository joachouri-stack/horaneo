"use client";

import { useContext, useState } from "react";
import { FieldErrorsContext } from "./fields";

/**
 * Limite d'un pack sur une ligne : le nombre, ou « Illimité ». Envoi identique à un champ
 * nombre : « Illimité » envoie une valeur vide (convention « vide = illimité »), sinon le
 * nombre saisi (0 = non inclus). L'interrupteur lui-même n'envoie rien.
 */
export function LimitField({
  id,
  name,
  label,
  unlimitedLabel,
  defaultValue,
  allowUnlimited = true,
}: {
  id: string;
  name: string;
  label: string;
  unlimitedLabel: string;
  /** null : illimité. */
  defaultValue: number | null;
  /** false : toujours un nombre (ex. SMS, jamais illimités). */
  allowUnlimited?: boolean;
}) {
  const [unlimited, setUnlimited] = useState(allowUnlimited && defaultValue === null);
  const error = useContext(FieldErrorsContext)[name];
  const errorId = `${id}-erreur`;
  return (
    <div className="border-b border-navy/10 py-2 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <label id={`${id}-libelle`} htmlFor={id} className="min-w-0 flex-1 basis-40 text-ink">
          {label}
        </label>
        <div className="ml-auto flex items-center gap-3">
          {unlimited ? (
            <input key="illimite" type="hidden" name={name} value="" />
          ) : (
            <input
              key="nombre"
              id={id}
              name={name}
              type="number"
              inputMode="numeric"
              min={0}
              required
              defaultValue={defaultValue ?? undefined}
              className="block min-h-12 w-24 rounded-xl border border-hairline bg-white px-4 py-3 text-base text-ink transition focus:border-accent focus:outline-none focus:ring-4 focus:ring-accent/10"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
            />
          )}
          {allowUnlimited && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink">
              <span className="relative inline-flex shrink-0">
                <input
                  type="checkbox"
                  role="switch"
                  aria-describedby={`${id}-libelle`}
                  checked={unlimited}
                  onChange={(event) => setUnlimited(event.target.checked)}
                  className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                />
                <span
                  aria-hidden="true"
                  className="h-7 w-12 rounded-full bg-navy/20 transition peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-0.5 top-0.5 size-6 rounded-full bg-white shadow transition peer-checked:translate-x-5"
                />
              </span>
              {unlimitedLabel}
            </label>
          )}
        </div>
      </div>
      {error && (
        <p id={errorId} className="mt-1 text-sm font-medium text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}
