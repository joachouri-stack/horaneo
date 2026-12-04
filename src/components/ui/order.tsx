/**
 * Flèches pour changer l'ordre d'une liste (prestations, photos, menu du site) : partout le même
 * bouton, assez grand pour le doigt, estompé quand il ne peut pas servir (la ligne ne bouge pas).
 */
export const ORDER_BUTTON =
  "flex size-10 shrink-0 items-center justify-center rounded-xl border border-hairline bg-white text-night transition hover:border-accent-line hover:text-accent disabled:pointer-events-none disabled:opacity-30";

const PATHS = {
  up: "m6 15 6-6 6 6",
  down: "m6 9 6 6 6-6",
  left: "m15 6-6 6 6 6",
  right: "m9 6 6 6-6 6",
};

export function OrderIcon({ direction }: { direction: keyof typeof PATHS }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[direction]} />
    </svg>
  );
}

/** Corbeille (retirer un élément de la liste). */
export function RemoveIcon() {
  return (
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
      <path d="M4 7h16M10 11v6M14 11v6M5.5 7l1 12a2 2 0 0 0 2 1.8h7a2 2 0 0 0 2-1.8l1-12M9 7V4.5h6V7" />
    </svg>
  );
}
