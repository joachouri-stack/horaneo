import { describe, expect, it } from "vitest";
import { CLIENT_TINTS, clientTints } from "@/lib/agenda-tints";

const at = (hour: number) => new Date(Date.UTC(2026, 11, 1, hour));

describe("couleurs des rendez-vous dans l'agenda", () => {
  it("un client garde sa couleur ; deux clients qui se suivent n'ont jamais la même", () => {
    const customers = Array.from({ length: 40 }, (_, index) => `client-${index}`);
    const items = customers.map((customerId, index) => ({
      id: `rdv-${index}`,
      customerId,
      staffId: "léa",
      startsAt: at(index),
    }));
    // Le même client revient à la fin.
    items.push({ id: "rdv-retour", customerId: "client-3", staffId: "inès", startsAt: at(1) });
    const tints = clientTints(items);
    for (let index = 1; index < customers.length; index++) {
      expect(tints.get(`rdv-${index}`)).not.toBe(tints.get(`rdv-${index - 1}`));
    }
    expect(tints.get("rdv-retour")).toBe(clientTints([items[3]]).get("rdv-3"));
    expect(CLIENT_TINTS).toContain(tints.get("rdv-0"));
  });

  it("même client deux fois de suite : même couleur", () => {
    const tints = clientTints([
      { id: "a", customerId: "sophie", staffId: "océane", startsAt: at(9) },
      { id: "b", customerId: "sophie", staffId: "océane", startsAt: at(10) },
    ]);
    expect(tints.get("a")).toBe(tints.get("b"));
  });
});
