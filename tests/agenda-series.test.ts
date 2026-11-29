import { describe, expect, it } from "vitest";
import { MAX_SERIES_LENGTH, seriesDates } from "@/modules/agenda/series";

describe("rendez-vous répétés : dates de la série", () => {
  it("tous les mardis pendant 2 mois", () => {
    const dates = seriesDates("2026-12-01", 1, 2);
    expect(dates[0]).toBe("2026-12-01");
    expect(dates.at(-1)).toBe("2026-01-26".replace("2026-01", "2027-01"));
    expect(dates).toHaveLength(9);
    expect(dates.every((day) => new Date(`${day}T12:00:00Z`).getUTCDay() === 2)).toBe(true);
  });

  it("toutes les 2 semaines pendant 1 mois, fin de mois respectée", () => {
    expect(seriesDates("2027-01-31", 2, 1)).toEqual(["2027-01-31", "2027-02-14", "2027-02-28"]);
  });

  it("jamais plus de rendez-vous que la limite", () => {
    expect(seriesDates("2026-12-01", 1, 6).length).toBeLessThanOrEqual(MAX_SERIES_LENGTH);
  });
});
