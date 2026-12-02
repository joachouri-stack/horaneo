"use client";

import { useEffect } from "react";

/**
 * Lien vers un champ précis (#identifiant) : déplie les blocs repliés qui le contiennent, le fait
 * défiler à l'écran et y place le curseur (ex. la fiche Google depuis une demande).
 */
export function OpenHashTarget() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    const target = document.getElementById(id);
    if (!target) return;
    for (let node = target.parentElement; node; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true;
    }
    target.scrollIntoView({ block: "center" });
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) target.focus();
  }, []);
  return null;
}
