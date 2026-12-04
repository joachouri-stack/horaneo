/**
 * Ce dont l'envoi des messages a besoin : un service d'e-mails, un service de SMS
 * et l'envoi de notifications (Web Push).
 * Implémentation réelle (Brevo) : `src/lib/messages/brevo.ts` ; les tests en utilisent une fausse.
 */

export type OutgoingEmail = {
  to: string[];
  subject: string;
  html: string;
  text: string;
  /** Nom affiché comme expéditeur (ex. le nom de l'établissement). */
  fromName: string;
  /** Les réponses de la cliente arrivent directement à l'établissement. */
  replyTo?: string | null;
  /**
   * E-mail d'offres : adresse de désinscription en un clic, envoyée dans les en-têtes
   * List-Unsubscribe et List-Unsubscribe-Post (exigés par Gmail et Yahoo).
   */
  unsubscribeUrl?: string | null;
  /** Étiquettes de suivi (ex. la campagne), renvoyées avec les retours de la messagerie. */
  tags?: string[];
};

export type OutgoingSms = {
  /** Numéro au format international (+33…). */
  to: string;
  /** Nom affiché comme expéditeur (11 caractères au plus). */
  sender: string;
  text: string;
};

/** Notification sur un téléphone ou un ordinateur (Web Push). */
export type OutgoingPush = {
  /** Abonnement fourni par le navigateur de la gérante. */
  subscription: { endpoint: string; p256dh: string; auth: string };
  title: string;
  body: string;
  /** Page ouverte quand on touche la notification. */
  url: string;
  /** Deux notifications de même étiquette se remplacent au lieu de s'empiler. */
  tag: string;
};

export interface MessageSenders {
  email(message: OutgoingEmail): Promise<{ id: string | null }>;
  sms(message: OutgoingSms): Promise<{ id: string | null }>;
  /** gone : l'abonnement n'existe plus (application désinstallée, notifications coupées). */
  push(message: OutgoingPush): Promise<{ gone: boolean }>;
}

/**
 * Expéditeur d'un SMS : le nom de l'établissement, en lettres et chiffres
 * sans accent (contrainte des opérateurs), 11 caractères au plus.
 */
/** Petits mots qu'un nom d'expéditeur raccourci ne doit pas garder à la fin (« Institut de »). */
const SENDER_STOP_WORDS = new Set([
  "de",
  "du",
  "des",
  "la",
  "le",
  "les",
  "l",
  "d",
  "et",
  "a",
  "au",
  "aux",
  "chez",
  "by",
]);

/**
 * Nom d'expéditeur des SMS : 11 caractères au plus, lettres et chiffres sans accent.
 * Raccourci sans couper un mot : « Spa Démo Lyon » → « SpaDemoLyon » (espaces retirés),
 * « Ma Beauté Institut » → « Ma Beaute » (mots entiers) ; sinon coupé net en dernier recours.
 */
export function smsSenderName(name: string, fallback: string): string {
  const MAX = 11;
  const words = (value: string) =>
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9 ]/g, "")
      .split(/\s+/)
      .filter(Boolean);
  const shorten = (value: string) => {
    const parts = words(value);
    const full = parts.join(" ");
    if (full.length <= MAX) return full;
    const joined = parts.map((part) => part[0].toUpperCase() + part.slice(1)).join("");
    if (joined.length <= MAX) return joined;
    const kept: string[] = [];
    for (const part of parts) {
      if ([...kept, part].join(" ").length > MAX) break;
      kept.push(part);
    }
    while (kept.length > 1 && SENDER_STOP_WORDS.has(kept[kept.length - 1].toLowerCase())) kept.pop();
    const byWords = kept.join(" ");
    return byWords.length >= 3 ? byWords : full.slice(0, MAX).trim();
  };
  const candidate = shorten(name);
  if (candidate.length >= 3 && /[A-Za-z]/.test(candidate)) return candidate;
  return shorten(fallback) || "Info";
}

/** Caractères accentués de l'alphabet SMS standard (GSM 03.38), gardés tels quels. */
const GSM7_ACCENTS = "àèéìòùÇÉÄÖÑÜäöñüÅåØøÆæß";
const GSM7_BASIC = /[A-Za-z0-9 @£$¥\n\r!"#¤%&'()*+,\-./:;<=>?¡§¿_]/;

/**
 * Texte de SMS dans l'alphabet standard : un caractère hors alphabet (ê, ç, â,
 * « », espace insécable…) fait passer le SMS en Unicode, limité à 70 caractères
 * par envoi, et double souvent son coût. On le remplace par son équivalent simple.
 */
export function toGsm7(text: string): string {
  return [...text]
    .map((char) => {
      if (GSM7_BASIC.test(char) || GSM7_ACCENTS.includes(char)) return char;
      if (char === "«" || char === "»" || char === "“" || char === "”") return '"';
      if (char === "’" || char === "‘") return "'";
      if (char === "\u00a0" || char === "\u202f") return " ";
      if (char === "–" || char === "—") return "-";
      if (char === "œ") return "oe";
      if (char === "Œ") return "OE";
      const base = char.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      return GSM7_BASIC.test(base) ? base : "";
    })
    .join("");
}

/** Caractères de l'alphabet SMS standard qui comptent double (table d'extension GSM 03.38). */
const GSM7_EXTENDED = "^{}\\[~]|€\f";

/**
 * Nombre de SMS facturés pour un texte : 160 caractères en un seul SMS, 153 par
 * SMS au-delà (en-tête de découpage) ; hors alphabet standard, 70 puis 67.
 */
export function smsSegments(text: string): number {
  let septets = 0;
  let gsm = true;
  for (const char of text) {
    if (GSM7_BASIC.test(char) || GSM7_ACCENTS.includes(char)) septets += 1;
    else if (GSM7_EXTENDED.includes(char)) septets += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (text.length === 0) return 1;
  if (gsm) return septets <= 160 ? 1 : Math.ceil(septets / 153);
  const units = text.length;
  return units <= 70 ? 1 : Math.ceil(units / 67);
}

/**
 * Texte d'un SMS ramené à un seul SMS : le nom variable (établissement) est
 * raccourci au besoin, le reste du modèle est gardé tel quel.
 */
export function fitSingleSms(build: (name: string) => string, name: string): string {
  let text = toGsm7(build(name));
  let length = name.length;
  while (smsSegments(text) > 1 && length > 3) {
    length -= 1;
    text = toGsm7(build(`${name.slice(0, length).trimEnd()}...`));
  }
  return text;
}
