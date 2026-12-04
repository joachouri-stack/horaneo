"use server";

import { z } from "zod";
import { withPlatform, withTenant } from "@/db/access";
import { chatModel } from "@/lib/ai/anthropic";
import { currentSiteTenant, publicLimits } from "@/lib/site/current";
import { consumeQuota, quotaStatus } from "@/modules/billing/usage";
import { chatbotBusinesses, chatInput, isNewConversation, prepareChat } from "@/modules/chatbot/chat";
import { conversationToken, isValidConversation } from "@/modules/chatbot/conversation";
import { type BookingLink, chatTools, runChatTool } from "@/modules/chatbot/tools";
import { AppError, type AppErrorCode } from "@/modules/errors";

/**
 * Chatbot du site public : une question du visiteur, une réponse. Rien n'est
 * conservé ; une nouvelle conversation compte dans le quota du mois du site.
 */

export type ChatResult =
  | { ok: true; reply: string | null; links: BookingLink[]; conversation: string }
  | { ok: false; error: AppErrorCode };

/** Erreurs montrées telles quelles au visiteur ; toute autre devient « assistant indisponible ». */
const VISITOR_ERRORS: AppErrorCode[] = ["rate_limited", "invalid", "chatbot_unavailable"];

/** Boutons « Réserver » affichés au plus sous une réponse. */
const MAX_LINKS = 3;

export async function askAssistantAction(raw: z.input<typeof chatInput>): Promise<ChatResult> {
  try {
    const site = await currentSiteTenant();
    if (!publicLimits.chat.attempt(site.ip)) throw new AppError("rate_limited");
    const model = chatModel();
    if (!model) throw new AppError("chatbot_unavailable");
    // Établissement de la conversation : celui choisi par le visiteur (site à plusieurs
    // établissements), sinon le seul où l'assistant est proposé.
    const offered = await withTenant(site.tenantId, (tx) => chatbotBusinesses(tx, site.tenantId));
    const businessId =
      offered.length === 1 && !raw.business
        ? offered[0].id
        : offered.find((item) => item.id === raw.business)?.id;
    if (!businessId) throw new AppError(offered.length === 0 ? "chatbot_unavailable" : "invalid");
    // Informations de l'établissement relues maintenant (prix, horaires… à jour).
    const request = await withTenant(
      site.tenantId,
      (tx) => prepareChat(tx, site.tenantId, raw),
      undefined,
      businessId,
    );
    // Nouvelle conversation (ou jeton absent, faux, expiré) : refusée si le quota du mois est
    // atteint ; elle n'est comptée qu'une fois la réponse obtenue (une panne ne coûte rien au
    // site), et un jeton est remis pour les questions suivantes.
    let conversation = raw.conversation ?? "";
    const isNew = isNewConversation(raw) || !isValidConversation(conversation, site.tenantId);
    if (isNew) {
      if (!publicLimits.chatNewPerSite.attempt(site.tenantId)) throw new AppError("rate_limited");
      const status = await withPlatform((tx) => quotaStatus(tx, site.tenantId, "aiChatConversations"));
      if (status.remaining !== null && status.remaining < 1) throw new AppError("chatbot_unavailable");
      conversation = conversationToken(site.tenantId);
    }
    if (!publicLimits.chatConversation.attempt(conversation)) throw new AppError("rate_limited");
    // Créneaux libres consultés à la demande du modèle ; chaque recherche donne un lien Réserver.
    const links: BookingLink[] = [];
    const answer = await model.reply({
      ...request,
      tools: chatTools,
      runTool: async (name, input) => {
        const { result, link } = await withTenant(
          site.tenantId,
          (tx) => runChatTool(tx, site.tenantId, name, input),
          undefined,
          businessId,
        );
        if (link) {
          const index = links.findIndex((item) => item.serviceId === link.serviceId);
          if (index >= 0) links.splice(index, 1);
          links.push(link);
        }
        return result;
      },
    });
    // Réponse obtenue : la conversation compte dans le quota du mois (épuisé entre-temps par une
    // autre conversation : la réponse est tout de même donnée).
    if (isNew)
      await withPlatform((tx) => consumeQuota(tx, site.tenantId, "aiChatConversations")).catch((error) => {
        if (!(error instanceof AppError)) throw error;
      });
    if (answer.kind !== "text") return { ok: true, reply: null, links: [], conversation };
    return { ok: true, reply: answer.text, links: links.slice(-MAX_LINKS), conversation };
  } catch (error) {
    // Messages pour un visiteur du site : jamais ceux du pack de la gérante (limite atteinte…).
    if (error instanceof AppError)
      return {
        ok: false,
        error: VISITOR_ERRORS.includes(error.code) ? error.code : "chatbot_unavailable",
      };
    if (error instanceof z.ZodError) return { ok: false, error: "invalid" };
    console.error("[chatbot]", error);
    return { ok: false, error: "chatbot_unavailable" };
  }
}
