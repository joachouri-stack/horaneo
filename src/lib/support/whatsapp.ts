import "server-only";
import { env } from "@/config/env";
import type { Transaction } from "@/db/client";
import { getPlatformSetting } from "@/modules/settings";

/**
 * Lien WhatsApp vers l'équipe (numéro réglé dans Admin → Réglages, sinon celui de
 * l'assistance), avec un message déjà écrit. null sans numéro.
 */
export async function supportWhatsappHref(tx: Transaction, message: string) {
  const number = (
    String(await getPlatformSetting(tx, "whatsapp_number")) ||
    env().SUPPORT_WHATSAPP ||
    ""
  ).replace(/\D/g, "");
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(message)}` : null;
}
