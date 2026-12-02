import { describe, expect, it } from "vitest";
import { z } from "zod";
import { toActionError } from "@/lib/actions/result";
import { AppError } from "@/modules/errors";

const schema = z.object({ name: z.string().min(1), quote: z.string().max(300) });

function validationError(input: unknown) {
  try {
    schema.parse(input);
  } catch (error) {
    return toActionError(error);
  }
  throw new Error("aucune erreur");
}

describe("résultat d'une action en erreur", () => {
  it("texte trop long : la limite est donnée pour ce champ", () => {
    expect(validationError({ name: "Laïla", quote: "x".repeat(383) })).toEqual({
      ok: false,
      error: "invalid",
      field: "quote",
      fields: ["quote"],
      maxLengths: { quote: 300 },
    });
  });

  it("champ vide : pas de limite, message habituel", () => {
    const result = validationError({ name: "", quote: "ok" });
    expect(result).toEqual({ ok: false, error: "invalid", field: "name", fields: ["name"] });
  });

  it("erreur métier : son code et son champ", () => {
    expect(toActionError(new AppError("quota_reached", "quote"))).toEqual({
      ok: false,
      error: "quota_reached",
      field: "quote",
    });
  });
});
