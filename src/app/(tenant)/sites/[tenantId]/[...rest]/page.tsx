import { notFound } from "next/navigation";

/**
 * Adresse inconnue sur le site d'un client : sa page « introuvable », dans ses couleurs et
 * avec son en-tête, au lieu de la page brute (en anglais) de Next.js.
 */
export default function UnknownSitePage() {
  notFound();
}
