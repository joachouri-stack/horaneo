import { desc, eq } from "drizzle-orm";
import type { Transaction } from "@/db/client";
import { messageLog, tenants } from "@/db/schema";

/**
 * Derniers e-mails de la file (rôle plateforme), pour vérifier dans l'admin qu'ils partent :
 * envoyé, en attente, écarté (avec la raison, ex. site de démonstration) ou refusé par le
 * fournisseur (avec son message d'erreur).
 */
export async function recentEmails(tx: Transaction, limit = 15) {
  const rows = await tx
    .select({
      id: messageLog.id,
      template: messageLog.templateKey,
      status: messageLog.status,
      recipient: messageLog.recipient,
      error: messageLog.error,
      attempts: messageLog.attempts,
      createdAt: messageLog.createdAt,
      sentAt: messageLog.sentAt,
      tenantName: tenants.name,
    })
    .from(messageLog)
    .leftJoin(tenants, eq(tenants.id, messageLog.tenantId))
    .where(eq(messageLog.channel, "email"))
    .orderBy(desc(messageLog.createdAt))
    .limit(limit);
  // Encore dans la file mais déjà essayé : le dernier refus du fournisseur est montré.
  return rows.map((row) => ({
    ...row,
    state:
      row.status === "queued" && row.attempts > 0 && row.error
        ? ("retrying" as const)
        : row.status === "delivered"
          ? ("sent" as const)
          : row.status,
  }));
}
