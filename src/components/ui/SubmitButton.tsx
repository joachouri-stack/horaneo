"use client";

import { useFormStatus } from "react-dom";

/**
 * Bouton d'envoi d'un formulaire simple (action qui redirige) : demande une
 * confirmation si besoin, et se désactive pendant l'envoi pour éviter un double clic.
 */
export function SubmitButton({
  children,
  confirm,
  className,
}: {
  children: React.ReactNode;
  confirm?: string;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending}
      // Pendant l'envoi : bouton estompé, curseur d'attente (même pour un style sur mesure).
      className={`${className ?? ""} aria-busy:cursor-wait aria-busy:opacity-60`}
      onClick={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
