/**
 * Petit carillon joué dans l'espace gérante quand une notification arrive alors que l'espace est
 * ouvert (le téléphone, lui, joue son propre son quand l'espace est fermé). Synthétisé, sans
 * fichier. Réglage par appareil : la gérante peut le couper.
 */

const STORAGE_KEY = "notification-sound";
let context: AudioContext | null = null;

function audio() {
  if (typeof window === "undefined") return null;
  const Context =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return null;
  context ??= new Context();
  return context;
}

/** Les navigateurs n'autorisent le son qu'après un geste : on prépare l'audio au premier toucher. */
export function unlockChime() {
  const ctx = audio();
  if (ctx && ctx.state === "suspended") void ctx.resume().catch(() => undefined);
}

export function chimeEnabled() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setChimeEnabled(on: boolean) {
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // Stockage indisponible (navigation privée) : le son reste actif.
  }
}

/** Joue le carillon ; renvoie false si le navigateur ne l'a pas permis. */
export function playChime() {
  const ctx = audio();
  if (!ctx || ctx.state !== "running") return false;
  const start = ctx.currentTime + 0.02;
  // Deux notes douces (mi, si), qui s'éteignent lentement.
  [
    { frequency: 659.25, at: 0 },
    { frequency: 987.77, at: 0.14 },
  ].forEach(({ frequency, at }) => {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start + at);
    gain.gain.linearRampToValueAtTime(0.22, start + at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.9);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(start + at);
    oscillator.stop(start + at + 0.95);
  });
  return true;
}
