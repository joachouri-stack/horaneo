"use server";

import { z } from "zod";
import { env } from "@/config/env";
import { chatModel } from "@/lib/ai/anthropic";
import { adminQuery, requireAdminContext } from "@/lib/admin/mutation";
import { loadMessages } from "@/i18n/messages";
import { createRateLimiter } from "@/lib/rate-limit";
import {
  assistantInput,
  assistantSystemPrompt,
  assistantTools,
  plansSummary,
  runAssistantTool,
} from "@/modules/admin-assistant/assistant";
import { flattenTexts, type TextEntry } from "@/modules/admin-assistant/knowledge";
import { AppError, type AppErrorCode } from "@/modules/errors";
import { getPlatformSetting } from "@/modules/settings";

/**
 * Assistant de l'administration : une question, une réponse. Rien n'est conservé ;
 * la conversation vit dans la page et est renvoyée à chaque question.
 */

export type AssistantResult = { ok: true; reply: string } | { ok: false; error: AppErrorCode };

/** Quelques questions par minute suffisent à une personne ; protège contre un emballement. */
const questions = createRateLimiter({ max: 15, windowMs: 60 * 1000 });

/** Textes de l'interface (français), lus une fois par démarrage du serveur. */
let texts: TextEntry[] | undefined;
async function interfaceTexts() {
  texts ??= flattenTexts(await loadMessages("fr"));
  return texts;
}

export async function askAdminAssistantAction(raw: z.input<typeof assistantInput>): Promise<AssistantResult> {
  try {
    const context = await requireAdminContext().catch(() => null);
    if (!context) return { ok: false, error: "session_expired" };
    if (!questions.attempt(context.userId)) throw new AppError("rate_limited");
    const input = assistantInput.safeParse(raw);
    if (!input.success) throw new AppError("invalid");
    const model = chatModel();
    if (!model) throw new AppError("chatbot_unavailable");
    const modelName = await adminQuery((tx) => getPlatformSetting(tx, "chatbot_model"));
    const deps = {
      texts: await interfaceTexts(),
      plans: () => adminQuery((tx) => plansSummary(tx)),
    };
    const answer = await model.reply({
      model: modelName,
      system: assistantSystemPrompt(env().PRODUCT_NAME),
      messages: input.data.messages,
      maxTokens: 4000,
      tools: assistantTools,
      runTool: (name, toolInput) => runAssistantTool(name, toolInput, deps),
      effort: "medium",
      maxToolRounds: 6,
    });
    if (answer.kind !== "text") throw new AppError("chatbot_unavailable");
    return { ok: true, reply: answer.text };
  } catch (error) {
    if (error instanceof AppError && ["rate_limited", "invalid", "chatbot_unavailable"].includes(error.code))
      return { ok: false, error: error.code };
    console.error("[assistant admin]", error);
    return { ok: false, error: "chatbot_unavailable" };
  }
}
