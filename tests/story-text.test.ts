import { describe, expect, it } from "vitest";
import { storySections } from "@/modules/site/story-text";

const laila = `Laïla:

Esthéticienne Facialiste, spécialiste du regard.

13 ans de passion et d’expertise.

Passionnée par l’esthétique depuis 13 ans, j’ai développé une expertise dans la beauté du regard et les soins du visage en tant que facialiste.

Grâce à de nombreuses formations, notamment auprès de laboratoires spécialisés et de médecins esthétiques, je perfectionne continuellement mon savoir-faire.

Expertise, passion et transmission sont au cœur de mon métier.`;

describe("texte « À propos » structuré", () => {
  it("nom, métier, points forts, paragraphes et phrase de fin", () => {
    const [section] = storySections(laila);
    expect(section.heading).toBe("Laïla");
    expect(section.tagline).toBe("Esthéticienne Facialiste, spécialiste du regard.");
    expect(section.highlights).toEqual(["13 ans de passion et d’expertise."]);
    expect(section.paragraphs).toHaveLength(2);
    expect(section.closing).toBe("Expertise, passion et transmission sont au cœur de mon métier.");
  });

  it("plusieurs personnes : une partie chacune", () => {
    const sections = storySections(
      `${laila}\n\nSarah :\nPraticienne en massages.\n\nUn long texte sur Sarah qui raconte son parcours, ses formations et sa manière de travailler avec ses clientes.`,
    );
    expect(sections.map((section) => section.heading)).toEqual(["Laïla", "Sarah"]);
    expect(sections[1].tagline).toBe("Praticienne en massages.");
  });

  it("texte simple : de simples paragraphes", () => {
    const sections = storySections("Notre institut a ouvert en 2015.\n\nNous aimons prendre soin de vous.");
    expect(sections).toHaveLength(1);
    expect(sections[0].heading).toBeUndefined();
    expect(sections[0].paragraphs).toHaveLength(1);
    expect(sections[0].closing).toBe("Nous aimons prendre soin de vous.");
  });
});
