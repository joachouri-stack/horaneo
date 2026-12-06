import { describe, expect, it } from "vitest";
import { clientIp } from "@/lib/client-ip";

const CLOUDFLARE = "172.68.10.20";

describe("adresse IP du visiteur", () => {
  it("sans Cloudflare : la dernière valeur de X-Forwarded-For (ajoutée par notre proxy)", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" }))).toBe("5.6.7.8");
  });

  it("passée par Cloudflare : l'adresse réelle du visiteur (cf-connecting-ip)", () => {
    const headers = new Headers({ "x-forwarded-for": CLOUDFLARE, "cf-connecting-ip": "81.2.3.4" });
    expect(clientIp(headers)).toBe("81.2.3.4");
    const ipv6 = new Headers({ "x-forwarded-for": "2606:4700:10::1", "cf-connecting-ip": "2a01:cb00::1" });
    expect(clientIp(ipv6)).toBe("2a01:cb00::1");
  });

  it("serveur appelé directement : cf-connecting-ip inventé par le visiteur est ignoré", () => {
    const headers = new Headers({ "x-forwarded-for": "9.9.9.9", "cf-connecting-ip": "1.1.1.1" });
    expect(clientIp(headers)).toBe("9.9.9.9");
  });

  it("valeurs invalides : aucune adresse plutôt qu'une adresse inventée", () => {
    expect(clientIp(new Headers())).toBeNull();
    expect(clientIp(new Headers({ "x-forwarded-for": "pas-une-ip" }))).toBeNull();
    const headers = new Headers({ "x-forwarded-for": CLOUDFLARE, "cf-connecting-ip": "n'importe quoi" });
    expect(clientIp(headers)).toBe(CLOUDFLARE);
  });
});
