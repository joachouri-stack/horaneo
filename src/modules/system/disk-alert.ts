import type { Transaction } from "@/db/client";
import { queueMessage } from "@/modules/messages/queue";

/**
 * Disque du serveur presque plein : e-mail et notification aux administratrices, au plus une
 * fois par jour tant que le seuil est dépassé (sinon plus aucune nouvelle version ne peut être
 * construite, et le site risque de s'arrêter).
 */
export async function queueDiskAlert(
  tx: Transaction,
  usage: { percent: number; freeBytes: number },
  threshold: number,
  now: Date,
) {
  if (usage.percent < threshold) return false;
  await queueMessage(tx, {
    tenantId: null,
    template: "admin.disk_alert",
    data: { percent: usage.percent, freeGb: Math.round((usage.freeBytes / 1024 ** 3) * 10) / 10 },
    dedupeKey: `admin.disk_alert:${now.toISOString().slice(0, 10)}`,
  });
  return true;
}
