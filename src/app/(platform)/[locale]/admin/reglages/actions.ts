"use server";

import { headers } from "next/headers";
import { z } from "zod";
import type { ActionResult } from "@/lib/actions/result";
import { adminMutation, form } from "@/lib/admin/mutation";
import { updatePlatformSettings } from "@/modules/billing/admin";
import { settingsFromForm } from "@/modules/billing/settings-form";
import { addShowcaseEntry, removeShowcaseEntry } from "@/modules/showcase/showcase";
import {
  queueAdminPushTest,
  removeDevice,
  saveDevice,
  type DeviceInput,
} from "@/modules/notifications/devices";

type Previous = ActionResult<unknown> | null;

/** Un onglet des Réglages : seuls ses réglages sont modifiés, les autres gardent leur valeur. */
export async function saveSettingsAction(_previous: Previous, data: FormData) {
  const raw = settingsFromForm(data);
  return adminMutation({ action: "settings.updated" }, (tx) => updatePlatformSettings(tx, raw));
}

/** « Ils nous font confiance » : ajout d'un témoignage sur l'accueil. */
export async function addShowcaseAction(_previous: Previous, data: FormData) {
  return adminMutation(
    (entry: Awaited<ReturnType<typeof addShowcaseEntry>>) => ({
      action: "showcase.added",
      targetType: "showcase",
      targetId: entry.id,
    }),
    (tx) =>
      addShowcaseEntry(tx, {
        name: form.text(data, "name"),
        activity: form.text(data, "activity"),
        url: form.text(data, "url"),
        quote: form.text(data, "quote"),
        author: form.text(data, "author"),
      }),
  );
}

export async function removeShowcaseAction(_previous: Previous, data: FormData) {
  const id = z.uuid().parse(form.text(data, "id"));
  return adminMutation({ action: "showcase.removed", targetType: "showcase", targetId: id }, (tx) =>
    removeShowcaseEntry(tx, id),
  );
}

// ─── Notifications sur les appareils de l'administratrice (demandes à traiter) ───

export async function enableAdminPushAction(device: DeviceInput) {
  const userAgent = (await headers()).get("user-agent");
  return adminMutation({ action: "push.enabled" }, (tx, { userId }) =>
    saveDevice(tx, { userId, device, userAgent }),
  );
}

export async function disableAdminPushAction(endpoint: string) {
  return adminMutation({ action: "push.disabled" }, (tx, { userId }) =>
    removeDevice(tx, { userId, endpoint: z.string().max(1000).parse(endpoint) }),
  );
}

export async function testAdminPushAction() {
  return adminMutation({ action: "push.test" }, (tx) => queueAdminPushTest(tx));
}
