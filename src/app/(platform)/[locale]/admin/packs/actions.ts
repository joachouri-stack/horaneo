"use server";

import { z } from "zod";
import { adminMutation, form } from "@/lib/admin/mutation";
import { billingGateway } from "@/lib/payments/stripe-billing";
import { archivePlan, FEATURE_KEYS, savePlan } from "@/modules/billing/admin";
import type { ActionResult } from "@/lib/actions/result";

type Previous = ActionResult<unknown> | null;

export async function savePlanAction(_previous: Previous, data: FormData) {
  const planId = z.uuid().parse(form.text(data, "planId"));
  return adminMutation(
    (result: Awaited<ReturnType<typeof savePlan>>) => ({
      action: "plan.updated",
      targetType: "plan",
      targetId: planId,
      details: result,
    }),
    (tx) =>
      savePlan(
        tx,
        planId,
        {
          name: form.text(data, "name"),
          description: form.text(data, "description"),
          price: form.text(data, "price"),
          onlineBookingsPerMonth: form.text(data, "onlineBookingsPerMonth"),
          members: form.text(data, "members"),
          photos: form.text(data, "photos"),
          services: form.text(data, "services"),
          smsPerMonth: form.text(data, "smsPerMonth"),
          pages: form.text(data, "pages"),
          customers: form.text(data, "customers"),
          aiChatConversations: form.text(data, "aiChatConversations"),
          whatsappConversations: form.text(data, "whatsappConversations"),
          aiTexts: form.text(data, "aiTexts"),
          aiImages: form.text(data, "aiImages"),
          chatbotQuestions: form.text(data, "chatbotQuestions"),
          extraLanguages: form.text(data, "extraLanguages"),
          documents: form.text(data, "documents"),
          documentStorageMb: form.text(data, "documentStorageMb"),
          signatureRequestsPerMonth: form.text(data, "signatureRequestsPerMonth"),
          noCommitmentFee: form.text(data, "noCommitmentFee"),
          // Cartes du site commercial : construites à partir des fonctions et quotas du pack.
          highlights: [],
          bookingTwinCode: form.text(data, "bookingTwinCode"),
          // Pastilles « feature » : une valeur par fonction cochée.
          features: FEATURE_KEYS.filter((key) => data.getAll("feature").includes(key)),
          isPublic: form.bool(data, "isPublic"),
        },
        billingGateway(),
      ),
  );
}

/** Suppression d'un ancien pack qui n'a plus de client (gardé en base pour l'historique). */
export async function archivePlanAction(_previous: Previous, data: FormData) {
  const planId = z.uuid().parse(form.text(data, "planId"));
  return adminMutation(
    (result: Awaited<ReturnType<typeof archivePlan>>) => ({
      action: "plan.archived",
      targetType: "plan",
      targetId: planId,
      details: result,
    }),
    (tx) => archivePlan(tx, planId),
  );
}
