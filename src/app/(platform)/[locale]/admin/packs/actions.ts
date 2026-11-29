"use server";

import { z } from "zod";
import { adminMutation, form } from "@/lib/admin/mutation";
import { billingGateway } from "@/lib/payments/stripe-billing";
import { FEATURE_KEYS, savePlan, settingsInput, updatePlatformSettings } from "@/modules/billing/admin";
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

export async function saveSettingsAction(_previous: Previous, data: FormData) {
  // Seuls les champs envoyés par le formulaire sont modifiés ; les autres gardent leur valeur.
  const raw: Record<string, unknown> = Object.fromEntries(
    Object.keys(settingsInput.shape)
      .filter((key) => data.has(key))
      .map((key) => [key, form.text(data, key)]),
  );
  // Case à cocher et liste de fonctions « Bientôt ».
  raw.site_buyout_enabled = form.bool(data, "site_buyout_enabled");
  raw.offer_no_commitment = form.bool(data, "offer_no_commitment");
  raw.yearly_billing_enabled = form.bool(data, "yearly_billing_enabled");
  // État de chaque solution : disponible, « Bientôt » ou en pause (masquée).
  if (data.has("solution_booking")) {
    const codes = ["booking", "commerce", "formation"] as const;
    raw.solutions_available = codes.filter((code) => form.text(data, `solution_${code}`) === "available");
    raw.solutions_hidden = codes.filter((code) => form.text(data, `solution_${code}`) === "hidden");
  }
  raw.features_soon = FEATURE_KEYS.filter((key) => form.bool(data, `soon_${key}`));
  return adminMutation({ action: "settings.updated" }, (tx) => updatePlatformSettings(tx, raw as never));
}
