"use client";

import { useEffect, useState } from "react";
import { Link } from "@/i18n/navigation";

/** Nom de fichier lisible : le nom du document, sans caractères interdits, en « .pdf ». */
export function pdfFileName(title: string) {
  const clean = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${clean || "document"}.pdf`;
}

/**
 * « Partager » : sur téléphone, envoie le fichier lui-même (WhatsApp, e-mail…)
 * avec le nom du document, sans aucun lien. Le fichier est préparé à
 * l'avance : le partage s'ouvre dès le toucher. Sans partage de fichiers
 * (ordinateur), ouvre la page « Exporter et partager ».
 */
export function ShareFileButton({
  fileUrl,
  title,
  fallbackHref,
  className,
  children,
}: {
  fileUrl: string;
  title: string;
  fallbackHref: string;
  className: string;
  children: React.ReactNode;
}) {
  const [file, setFile] = useState<File | null>(null);

  useEffect(() => {
    const probe = new File([new Uint8Array(1)], "document.pdf", { type: "application/pdf" });
    if (typeof navigator.canShare !== "function" || !navigator.canShare({ files: [probe] })) return;
    let cancelled = false;
    void fetch(fileUrl, { credentials: "same-origin" })
      .then((response) => (response.ok ? response.blob() : null))
      .then((blob) => {
        if (blob && !cancelled) setFile(new File([blob], pdfFileName(title), { type: "application/pdf" }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [fileUrl, title]);

  return (
    <Link
      href={fallbackHref}
      className={className}
      onClick={(event) => {
        if (!file) return;
        event.preventDefault();
        // Le fichier seul : ni texte ni lien, pour que la messagerie n'affiche que le document.
        navigator.share({ files: [file] }).catch(() => undefined);
      }}
    >
      {children}
    </Link>
  );
}
