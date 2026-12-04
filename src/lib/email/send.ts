import "server-only";
import { env } from "@/config/env";

/** Délai maximal d'une requête à Brevo. */
const BREVO_TIMEOUT_MS = 20_000;

/**
 * Envoi d'e-mails.
 * - Avec BREVO_API_KEY : envoi réel par Brevo.
 * - Sans clé, en développement : l'e-mail est affiché dans le terminal.
 * - Pendant les tests : l'e-mail est gardé dans `testOutbox`.
 * - Sans clé, en production : erreur (un e-mail ne doit jamais se perdre en silence).
 */

export type Email = {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  fromName?: string;
  replyTo?: string | null;
  /** E-mail d'offres : désinscription en un clic (en-têtes List-Unsubscribe, RFC 8058). */
  unsubscribeUrl?: string | null;
  /** Étiquettes de suivi, renvoyées par Brevo avec les retours (erreur, plainte…). */
  tags?: string[];
};

export const testOutbox: Email[] = [];

export async function sendEmail(email: Email): Promise<{ id: string | null }> {
  const config = env();
  const fromName = email.fromName ?? config.PRODUCT_NAME;
  const fromAddress = config.EMAIL_FROM_ADDRESS ?? `no-reply@${config.MAIN_DOMAIN}`;
  const recipients = Array.isArray(email.to) ? email.to : [email.to];

  if (config.NODE_ENV === "test") {
    testOutbox.push(email);
    return { id: null };
  }

  if (!config.BREVO_API_KEY) {
    if (config.NODE_ENV === "production")
      throw new Error("BREVO_API_KEY manquante : impossible d'envoyer l'e-mail.");
    console.info(
      `\n📧 E-mail pour ${recipients.join(", ")} (de « ${fromName} ») — ${email.subject}\n${email.text}\n`,
    );
    return { id: null };
  }

  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    // Pas d'attente sans fin si Brevo ne répond pas : le message est réessayé plus tard.
    signal: AbortSignal.timeout(BREVO_TIMEOUT_MS),
    headers: {
      "api-key": config.BREVO_API_KEY,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      sender: { name: fromName, email: fromAddress },
      to: recipients.map((address) => ({ email: address })),
      replyTo: email.replyTo ? { email: email.replyTo } : undefined,
      headers: email.unsubscribeUrl
        ? {
            "List-Unsubscribe": `<${email.unsubscribeUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          }
        : undefined,
      tags: email.tags?.length ? email.tags : undefined,
      subject: email.subject,
      htmlContent: email.html,
      textContent: email.text,
    }),
  });
  if (!response.ok) {
    throw new Error(`Brevo a refusé l'e-mail (${response.status}) : ${await response.text()}`);
  }
  const body = (await response.json().catch(() => ({}))) as { messageId?: string };
  return { id: body.messageId ?? null };
}
