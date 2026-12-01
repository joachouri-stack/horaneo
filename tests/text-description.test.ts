import { describe, expect, it } from "vitest";
import { tidyDescription } from "@/lib/text-description";

describe("description d'une prestation", () => {
  it("garde les retours à la ligne, retire les espaces et lignes vides en trop", () => {
    expect(tidyDescription("  Un soin   doux.\r\n\r\n\r\n\nBienfaits :  éclat  \n- hydratation ")).toBe(
      "Un soin doux.\n\nBienfaits : éclat\n- hydratation",
    );
    expect(tidyDescription("Une seule ligne")).toBe("Une seule ligne");
  });
});
