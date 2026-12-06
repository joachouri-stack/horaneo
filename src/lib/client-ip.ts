import "server-only";
import { BlockList, isIP } from "node:net";
import { CLOUDFLARE_IP_RANGES } from "@/config/proxies";
import { env } from "@/config/env";

/**
 * Adresse IP du visiteur, pour la limitation des tentatives et le journal admin.
 *
 * 1. L'en-tête configuré (CLIENT_IP_HEADERS, X-Forwarded-For par défaut) : le visiteur peut
 *    écrire ce qu'il veut au début, seule la dernière valeur, ajoutée par notre propre proxy,
 *    est fiable. C'est l'adresse qui s'est connectée au serveur.
 * 2. Si cette adresse est celle de Cloudflare, la requête est passée par Cloudflare : l'adresse
 *    réelle du visiteur est dans cf-connecting-ip (sinon, tous les visiteurs passant par le même
 *    serveur de Cloudflare partageraient la même limite). Venue d'ailleurs, cf-connecting-ip est
 *    ignoré : le serveur appelé directement ne doit pas laisser choisir son adresse.
 */
export function clientIp(requestHeaders: Headers): string | null {
  const config = env();
  const header = config.CLIENT_IP_HEADERS.split(",")[0].trim().toLowerCase();
  const peer = lastValidIp(requestHeaders.get(header));
  if (!peer) return null;
  if (isCloudflare(peer, config.CLOUDFLARE_IP_RANGES)) {
    const visitor = lastValidIp(requestHeaders.get("cf-connecting-ip"));
    if (visitor) return visitor;
  }
  return peer;
}

function lastValidIp(value: string | null): string | null {
  const ip = (value ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .at(-1);
  return ip && isIP(ip) ? ip : null;
}

let cached: { source: string | undefined; list: BlockList } | null = null;

function isCloudflare(ip: string, override: string | undefined): boolean {
  if (!cached || cached.source !== override) {
    const list = new BlockList();
    const ranges = override
      ? override
          .split(",")
          .map((range) => range.trim())
          .filter(Boolean)
      : CLOUDFLARE_IP_RANGES;
    for (const range of ranges) {
      const [address, prefix] = range.split("/");
      const family = isIP(address) === 6 ? "ipv6" : "ipv4";
      if (isIP(address) && Number.isInteger(Number(prefix))) list.addSubnet(address, Number(prefix), family);
    }
    cached = { source: override, list };
  }
  return cached.list.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");
}
