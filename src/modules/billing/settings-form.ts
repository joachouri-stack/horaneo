import { FEATURE_KEYS, settingsInput } from "./admin";

type SettingKey = keyof typeof settingsInput.shape;

/** Réglages saisis par une case (interrupteur) ou une liste de cases : jamais lus comme du texte. */
const SWITCHES = ["site_buyout_enabled", "offer_no_commitment", "yearly_billing_enabled"] as const;
const SOLUTION_CODES = ["booking", "commerce", "formation"] as const;

/**
 * Réglages envoyés par un onglet de la page Réglages. Chaque onglet est un formulaire à part :
 * seuls les réglages présents dans ce formulaire sont renvoyés, les autres gardent leur valeur.
 *
 * Une case décochée n'est pas envoyée par le navigateur : le formulaire déclare donc ses cases
 * avec des champs cachés `switches` (ex. « yearly_billing_enabled », « features_soon »). Une case
 * déclarée mais absente vaut « non » ; une case non déclarée n'est pas modifiée.
 */
export function settingsFromForm(data: FormData): Partial<Record<SettingKey, unknown>> {
  const text = (key: string) => String(data.get(key) ?? "");
  const on = (key: string) => data.get(key) === "on" || data.get(key) === "true";
  const switches = new Set(data.getAll("switches").map(String));
  const raw: Partial<Record<SettingKey, unknown>> = {};
  for (const key of Object.keys(settingsInput.shape) as SettingKey[]) {
    if (key === "features_soon" || (SWITCHES as readonly string[]).includes(key)) continue;
    if (data.has(key)) raw[key] = text(key);
  }
  for (const key of SWITCHES) if (switches.has(key)) raw[key] = on(key);
  // Fonctions annoncées « Bientôt » : une pastille cochée par fonction pas encore livrée.
  if (switches.has("features_soon")) {
    const soon = new Set(data.getAll("features_soon").map(String));
    raw.features_soon = FEATURE_KEYS.filter((key) => soon.has(key));
  }
  // État de chaque solution : disponible, « Bientôt » ou en pause (masquée).
  if (data.has("solution_booking")) {
    raw.solutions_available = SOLUTION_CODES.filter((code) => text(`solution_${code}`) === "available");
    raw.solutions_hidden = SOLUTION_CODES.filter((code) => text(`solution_${code}`) === "hidden");
  }
  return raw;
}
