import { describe, expect, it } from "vitest";
import { arrangeMenu, type MenuCandidate } from "@/modules/site/menu";

const candidates: MenuCandidate[] = [
  {
    key: "business:00000000-0000-4000-8000-000000000001",
    href: "/avec/laila",
    label: "Esthétique",
    visible: true,
  },
  {
    key: "category:00000000-0000-4000-8000-000000000002",
    href: "/formation",
    label: "Formations",
    visible: false,
    category: true,
  },
  { key: "about", href: "/etablissement", label: "L'établissement", visible: true },
  { key: "practical", href: "/infos-pratiques", label: "Infos pratiques", visible: true },
  { key: "account", href: "/mes-rendez-vous", label: "Mes rendez-vous", visible: true, last: true },
  { key: "pro", href: "/espace-pro", label: "Espace professionnel", visible: true, last: true },
];

describe("menu principal du site", () => {
  it("sans réglage : ordre et noms par défaut", () => {
    const menu = arrangeMenu(candidates, {}, "fr");
    expect(menu.map((item) => item.label)).toEqual([
      "Esthétique",
      "Formations",
      "L'établissement",
      "Infos pratiques",
      "Mes rendez-vous",
      "Espace professionnel",
    ]);
    expect(menu.filter((item) => item.visible).map((item) => item.key)).not.toContain(candidates[1].key);
  });

  it("ordre choisi, noms changés, liens masqués ; les liens de fin restent à la fin", () => {
    const menu = arrangeMenu(
      candidates,
      {
        order: ["practical", "about"],
        visibility: { about: false, pro: true },
        labels: { practical: { fr: "Contact" } },
      },
      "fr",
    );
    expect(menu.map((item) => item.key)).toEqual([
      "practical",
      "about",
      candidates[0].key,
      candidates[1].key,
      "account",
      "pro",
    ]);
    expect(menu[0]).toMatchObject({ label: "Contact", defaultLabel: "Infos pratiques" });
    expect(menu.find((item) => item.key === "about")?.visible).toBe(false);
  });

  it("catégorie : sa visibilité reste celle de la catégorie", () => {
    const menu = arrangeMenu(candidates, { visibility: { [candidates[1].key]: true } }, "fr");
    expect(menu.find((item) => item.key === candidates[1].key)?.visible).toBe(false);
  });
});

describe("menu : deux liens du même nom", () => {
  const withStory: MenuCandidate[] = [
    ...candidates,
    { key: "story", href: "/a-propos", label: "À propos", visible: true },
  ];

  it("une catégorie renommée comme une page garde son propre nom", () => {
    const menu = arrangeMenu(withStory, { labels: { [candidates[1].key]: { fr: " à  PROPOS " } } }, "fr");
    expect(menu.filter((item) => item.label === "À propos").map((item) => item.key)).toEqual(["story"]);
    expect(menu.find((item) => item.key === candidates[1].key)?.label).toBe("Formations");
  });

  it("deux noms changés identiques : seul le premier est gardé", () => {
    const menu = arrangeMenu(
      withStory,
      { labels: { practical: { fr: "Contact" }, about: { fr: "contact" } } },
      "fr",
    );
    expect(menu.find((item) => item.key === "about")?.label).toBe("contact");
    expect(menu.find((item) => item.key === "practical")?.label).toBe("Infos pratiques");
  });
});
