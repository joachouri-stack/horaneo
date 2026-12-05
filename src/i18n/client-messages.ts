/**
 * Textes utilisés par les composants du navigateur (`useTranslations` dans un fichier
 * « use client ») : seuls ceux-là sont envoyés au navigateur. Les pages rendues sur le
 * serveur lisent toutes les traductions sans rien envoyer. Envoyer tout le fichier
 * alourdissait chaque page et chaque réponse après un clic (350 Ko).
 *
 * Un composant du navigateur qui utilise un nouveau groupe de textes doit l'ajouter ici :
 * tests/client-messages.test.ts le vérifie en lisant le code.
 */
export const CLIENT_MESSAGE_PATHS = [
  "admin.assistant",
  "admin.create",
  "admin.errors",
  "admin.nav",
  "admin.security",
  "admin.tenant.hours",
  "admin.tenant.staffHours",
  "admin.tenant.logo",
  "admin.tenant.photos",
  "admin.tenant.tabs",
  "auth",
  "booking",
  "common",
  "errors",
  "formFill",
  "home.options",
  "languages",
  "manager.agenda.drag",
  "manager.agenda.phoneCalendar",
  "manager.appointment",
  "manager.back",
  "manager.campaigns.editor",
  "manager.campaigns.preview",
  "manager.campaigns.send",
  "manager.customers",
  "manager.documents.assets",
  "manager.documents.categories",
  "manager.documents.customer",
  "manager.documents.drag",
  "manager.documents.editor",
  "manager.documents.folderMenu",
  "manager.documents.export",
  "manager.documents.forms.appointment",
  "manager.documents.forms.builder",
  "manager.documents.import",
  "manager.documents.menu",
  "manager.documents.invoices.form",
  "manager.documents.organize",
  "manager.documents.quotes",
  "manager.documents.scan",
  "manager.documents.signature",
  "manager.documents.viewer",
  "manager.documents.zip",
  "manager.manual",
  "manager.more",
  "manager.photos",
  "manager.settings",
  "manager.site.logo",
  "manager.site.editor.menu",
  "manager.tabs",
  "manager.team",
  "manager.today",
  "manager.unavailability",
  "order",
  "platformErrors",
  "share",
  "signer.pad",
  "site",
  "status",
  "weekdays",
] as const;

/** Groupes de textes propres aux espaces gérante et admin, et au site des clients. */
const SPACE_NAMESPACES = ["manager", "admin", "site", "booking"];

/**
 * Groupes utilisés dans les espaces gérante et admin (leurs composants, et les composants
 * communs : formulaires, boutons, sélecteur de langue). Le site des clients, la boutique
 * et la page de commande ont leurs propres textes, jamais envoyés ici.
 */
const SPACE_GROUPS = [
  "admin",
  "manager",
  "auth",
  "common",
  "errors",
  "languages",
  "platformErrors",
  "status",
  "weekdays",
];

export const SPACE_CLIENT_PATHS = CLIENT_MESSAGE_PATHS.filter((path) =>
  SPACE_GROUPS.includes(path.split(".")[0]),
);

type Tree = { [key: string]: unknown };

/** Copie des seuls textes demandés (chemins « a.b.c »), avec leur arborescence. */
export function pickMessages(messages: Tree, paths: readonly string[]): Tree {
  const result: Tree = {};
  for (const path of paths) {
    const keys = path.split(".");
    let source: unknown = messages;
    for (const key of keys) source = source && typeof source === "object" ? (source as Tree)[key] : undefined;
    if (source === undefined) continue;
    let target = result;
    for (const key of keys.slice(0, -1)) {
      if (!target[key] || typeof target[key] !== "object") target[key] = {};
      target = target[key] as Tree;
    }
    target[keys[keys.length - 1]] = source;
  }
  return result;
}

/** Textes des espaces gérante et admin (composants du navigateur). */
export function spaceClientMessages(messages: Tree) {
  return pickMessages(messages, SPACE_CLIENT_PATHS);
}

/** Textes du site commercial et des pages publiques (sans ceux des espaces). */
export function platformClientMessages(messages: Tree) {
  return pickMessages(
    messages,
    CLIENT_MESSAGE_PATHS.filter((path) => !SPACE_NAMESPACES.includes(path.split(".")[0])),
  );
}
