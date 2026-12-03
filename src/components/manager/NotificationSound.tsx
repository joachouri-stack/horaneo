"use client";

import { useEffect } from "react";
import { useRouter } from "@/i18n/navigation";
import { chimeEnabled, playChime, unlockChime } from "@/lib/push/chime";
import { rememberOpenedFromSite } from "@/lib/push/opened-from-site";

/**
 * Espace ouvert : à chaque notification reçue, le service worker demande à la page de jouer le
 * carillon. Si la page a pu le jouer, la notification s'affiche sans le son du téléphone (pas de
 * double son) ; sinon, le téléphone joue le sien. La page se met aussi à jour.
 */
export function NotificationSound() {
  const router = useRouter();
  useEffect(() => {
    // Arrivée depuis l'application du site de l'établissement : retenue pour la page des notifications.
    rememberOpenedFromSite();
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "notification-sound") return;
      const played = document.visibilityState === "visible" && chimeEnabled() && playChime();
      event.ports[0]?.postMessage({ played });
      // La cloche et les listes se mettent à jour (nouvelle réservation visible sans recharger).
      router.refresh();
    };
    const unlock = () => unlockChime();
    navigator.serviceWorker.addEventListener("message", onMessage);
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      navigator.serviceWorker.removeEventListener("message", onMessage);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [router]);
  return null;
}
