import { timingSafeEqual } from "node:crypto";
import { env } from "@/config/env";
import { withPlatform } from "@/db/access";
import { recordEmailEvents, type EmailEvent } from "@/modules/campaigns/sending";

/**
 * Retours des e-mails envoyés par Brevo (webhook « transactionnel ») : livré, ouvert, cliqué,
 * adresse invalide, plainte, désinscription. Adresse à configurer chez Brevo :
 * https://<domaine>/api/brevo/webhook?token=<BREVO_WEBHOOK_SECRET>
 */
export async function POST(request: Request) {
  const secret = env().BREVO_WEBHOOK_SECRET;
  if (!secret) return new Response("BREVO_WEBHOOK_SECRET non configurée", { status: 503 });
  const given = Buffer.from(new URL(request.url).searchParams.get("token") ?? "");
  const expected = Buffer.from(secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return new Response("Accès refusé", { status: 401 });

  const body = (await request.json().catch(() => null)) as unknown;
  if (!body || typeof body !== "object") return new Response("Contenu invalide", { status: 400 });
  // Un événement, ou une liste d'événements.
  const events = (Array.isArray(body) ? body : [body]).map(toEvent).filter((event) => event !== null);
  const recorded = await withPlatform((tx) => recordEmailEvents(tx, events));
  return Response.json({ received: events.length, recorded });
}

function toEvent(raw: unknown): EmailEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const event = typeof value.event === "string" ? value.event : null;
  if (!event) return null;
  const messageId = value["message-id"] ?? value.messageId;
  const tags = Array.isArray(value.tags)
    ? value.tags.filter((tag): tag is string => typeof tag === "string")
    : typeof value.tag === "string"
      ? [value.tag]
      : [];
  return { event, messageId: typeof messageId === "string" ? messageId : null, tags };
}
