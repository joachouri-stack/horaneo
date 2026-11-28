/** Pictogramme d'un document PDF (vignette de la liste). */
export function DocumentIcon({ size = "size-11" }: { size?: string }) {
  return (
    <span
      className={`flex ${size} shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-[22px]"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9 13h6M9 17h4" />
      </svg>
    </span>
  );
}
