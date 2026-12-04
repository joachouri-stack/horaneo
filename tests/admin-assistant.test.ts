import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assistantInput, assistantSystemPrompt, runAssistantTool } from "@/modules/admin-assistant/assistant";
import { flattenTexts, formatResults, normalize, searchTexts } from "@/modules/admin-assistant/knowledge";

const fr = JSON.parse(readFileSync(path.join(__dirname, "..", "messages", "fr.json"), "utf8"));
const texts = flattenTexts(fr);

describe("assistant de l'administration", () => {
  it("met tous les textes à plat, chacun avec sa clé", () => {
    expect(flattenTexts({ a: { b: "Bonjour", c: { d: "Prix" } } })).toEqual([
      { key: "a.b", text: "Bonjour" },
      { key: "a.c.d", text: "Prix" },
    ]);
    expect(texts.length).toBeGreaterThan(1000);
  });

  it("cherche sans accents ni majuscules, et trouve les réglages réels", () => {
    expect(normalize("Témoignages ÉTÉ")).toBe("temoignages ete");
    const results = searchTexts(texts, "témoignages accueil");
    expect(results.length).toBeGreaterThan(0);
    expect(results.some((entry) => entry.key.startsWith("admin.settings.showcase"))).toBe(true);
    expect(searchTexts(texts, "le la de")).toEqual([]);
  });

  it("outils : recherche lisible, packs à la demande, outil inconnu refusé", async () => {
    const deps = { texts, plans: async () => "Pack « Pro »" };
    const found = await runAssistantTool("chercher_dans_l_interface", { recherche: "acompte" }, deps);
    expect(found).toMatch(/acompte/i);
    expect(await runAssistantTool("packs_en_vente", {}, deps)).toBe("Pack « Pro »");
    expect(await runAssistantTool("supprimer_tout", {}, deps)).toBe("Outil inconnu.");
    expect(formatResults([])).toBe("Aucun texte trouvé pour cette recherche.");
  });

  it("conversation : commence et finit par une question, pas trop longue", () => {
    expect(
      assistantInput.safeParse({ messages: [{ role: "user", content: "Où sont les packs ?" }] }).success,
    ).toBe(true);
    expect(assistantInput.safeParse({ messages: [{ role: "assistant", content: "Bonjour" }] }).success).toBe(
      false,
    );
    expect(
      assistantInput.safeParse({ messages: [{ role: "user", content: "x".repeat(2001) }] }).success,
    ).toBe(false);
  });

  it("consignes : nom du produit, en français, sans rien inventer", () => {
    const prompt = assistantSystemPrompt("Sirine");
    expect(prompt).toContain("Sirine");
    expect(prompt).toContain("N'invente jamais");
  });
});
