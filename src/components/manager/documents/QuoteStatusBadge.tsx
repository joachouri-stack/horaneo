/** Pastille de l'état d'un devis (liste et fiche). */
const STYLES: Record<string, string> = {
  pending: "bg-mist-50 text-ink-soft",
  expired: "bg-warning-soft text-warning-ink",
  accepted: "bg-success-soft text-success-ink",
  declined: "bg-danger-soft text-danger-ink",
  invoiced: "bg-accent-soft text-accent-strong",
  replaced: "bg-mist-50 text-ink-soft line-through decoration-1",
};

export function QuoteStatusBadge({ status, label }: { status: string; label: string }) {
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-[0.8125rem] font-medium ${STYLES[status] ?? STYLES.pending}`}
    >
      {label}
    </span>
  );
}
