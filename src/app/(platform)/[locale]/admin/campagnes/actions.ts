"use server";

import { z } from "zod";
import type { ActionResult } from "@/lib/actions/result";
import { adminMutation, form } from "@/lib/admin/mutation";
import { resumeCampaigns, stopCampaign, suspendCampaigns } from "@/modules/campaigns/tracking";

type Previous = ActionResult<unknown> | null;
const tenantIdOf = (data: FormData) => z.uuid().parse(form.text(data, "tenantId"));

/** Suspend les campagnes d'un client (plus aucun envoi ni nouvelle campagne). */
export async function suspendCampaignsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation({ action: "campaigns.suspended", tenantId }, (tx) =>
    suspendCampaigns(tx, tenantId, "admin"),
  );
}

/** Lève la suspension : les envois en attente reprennent au prochain passage. */
export async function resumeCampaignsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation({ action: "campaigns.resumed", tenantId }, (tx) => resumeCampaigns(tx, tenantId));
}

/** Arrête définitivement une campagne en cours ou programmée. */
export async function stopCampaignAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = z.uuid().parse(form.text(data, "id"));
  return adminMutation({ action: "campaign.stopped", tenantId, targetType: "campaign", targetId: id }, (tx) =>
    stopCampaign(tx, tenantId, id),
  );
}
