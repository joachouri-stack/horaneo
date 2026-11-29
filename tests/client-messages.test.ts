import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLIENT_MESSAGE_PATHS, pickMessages, SPACE_CLIENT_PATHS } from "@/i18n/client-messages";
import messages from "../messages/fr.json";

/**
 * Les composants du navigateur ne reçoivent que les textes de CLIENT_MESSAGE_PATHS : chaque
 * groupe qu'ils utilisent doit y figurer, sinon le texte manque à l'écran.
 */

const root = path.resolve(import.meta.dirname, "../src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

/** Groupes de textes lus par les composants qui utilisent le crochet useTranslations. */
function usedNamespaces(files = sourceFiles(root)) {
  const used = new Map<string, string>();
  for (const file of files) {
    const code = readFileSync(file, "utf8");
    if (!code.includes("useTranslations")) continue;
    const name = path.relative(root, file);
    for (const match of code.matchAll(/useTranslations\(\s*"([^"]+)"\s*\)/g)) used.set(match[1], name);
    // Sans groupe : chaque clé écrite en entier (« errors.x », ou `errors.${…}`).
    if (/useTranslations\(\s*\)/.test(code)) {
      for (const match of code.matchAll(/\bt\(\s*"([\w.]+)\.\w+"/g)) used.set(match[1], name);
      for (const match of code.matchAll(/\bt\(\s*`([\w.]+)\.\$\{/g)) used.set(match[1], name);
    }
  }
  return used;
}

/** Groupe utilisé en entier par un seul composant, mais dont il ne lit que quelques clés. */
const PARTIAL: Record<string, string[]> = {
  // Lien de retour de l'espace gérante (ManagerMain) : manager.back, manager.tabs, manager.more.
  manager: ["manager.back", "manager.tabs", "manager.more"],
};

/** Composants affichés dans les espaces gérante et admin (et composants communs). */
const SPACE_DIRS = [
  "components/admin",
  "components/manager",
  "components/auth",
  "components/ui",
  "app/(platform)/[locale]/espace",
  "app/(platform)/[locale]/admin",
];

function coveredBy(list: readonly string[]) {
  return (namespace: string) =>
    list.some((p) => namespace === p || namespace.startsWith(`${p}.`)) ||
    (namespace in PARTIAL && PARTIAL[namespace].every((p) => list.includes(p)));
}

describe("textes envoyés au navigateur", () => {
  it("couvrent chaque groupe utilisé par un composant", () => {
    const covered = coveredBy(CLIENT_MESSAGE_PATHS);
    const missing = [...usedNamespaces()].filter(([namespace]) => !covered(namespace));
    expect(missing).toEqual([]);
  });

  it("couvrent, dans les espaces gérante et admin, chaque groupe de leurs composants", () => {
    const files = sourceFiles(root).filter((file) =>
      SPACE_DIRS.some((dir) => path.relative(root, file).startsWith(dir)),
    );
    const covered = coveredBy(SPACE_CLIENT_PATHS);
    const missing = [...usedNamespaces(files)].filter(([namespace]) => !covered(namespace));
    expect(missing).toEqual([]);
  });

  it("ne citent que des groupes qui existent", () => {
    const picked = pickMessages(messages, CLIENT_MESSAGE_PATHS);
    const exists = (p: string) =>
      p.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown>)?.[key], picked) !==
      undefined;
    expect(CLIENT_MESSAGE_PATHS.filter((p) => !exists(p))).toEqual([]);
  });

  it("restent bien plus légers que le fichier complet", () => {
    const full = JSON.stringify(messages).length;
    const sent = JSON.stringify(pickMessages(messages, CLIENT_MESSAGE_PATHS)).length;
    expect(sent).toBeLessThan(full / 2);
  });
});
