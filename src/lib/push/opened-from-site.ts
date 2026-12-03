/**
 * Sur iPhone, la gérante peut avoir ajouté à l'écran d'accueil l'application de SON site (celle
 * de ses clientes) et rejoindre l'espace pro par son menu « Espace professionnel ». L'espace
 * s'ouvre alors dans une fenêtre de passage (croix et adresse en haut) : les notifications ne
 * peuvent pas s'y activer durablement. On le repère à l'arrivée depuis une autre adresse, et on
 * s'en souvient le temps de cette fenêtre.
 */

const KEY = "espace-opened-from-site";

function standalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** À appeler au chargement de l'espace : retient une arrivée depuis l'application d'un autre site. */
export function rememberOpenedFromSite() {
  try {
    if (!standalone() || !document.referrer) return;
    if (new URL(document.referrer).origin !== window.location.origin) sessionStorage.setItem(KEY, "1");
  } catch {
    // Adresse illisible ou stockage indisponible : rien à retenir.
  }
}

/** Vrai si l'espace est affiché dans l'application d'un autre site (fenêtre de passage). */
export function openedFromSite() {
  rememberOpenedFromSite();
  try {
    return standalone() && sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}
