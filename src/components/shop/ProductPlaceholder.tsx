/** Produit sans photo : un petit sac, le même dans la boutique et le panier. */
export function ProductPlaceholder({ className = "size-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M5.5 8.5h13l-1 11.5h-11zM9 8.5V7a3 3 0 0 1 6 0v1.5" />
    </svg>
  );
}
