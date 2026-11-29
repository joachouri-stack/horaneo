"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  fillFormOnSiteAction,
  requestFormAction,
} from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { ui } from "@/components/ui/styles";
import { useRouter } from "@/i18n/navigation";

/**
 * Envoyer un formulaire à la cliente d'un rendez-vous (e-mail), ou le faire
 * remplir sur place (ouvert dans un nouvel onglet, sur la tablette du salon).
 */
export function AppointmentForms({
  tenantId,
  appointmentId,
  customerId,
  hasEmail,
  templates,
}: {
  tenantId: string;
  appointmentId: string;
  customerId: string;
  hasEmail: boolean;
  templates: { id: string; title: string }[];
}) {
  const t = useTranslations("manager.documents.forms.appointment");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const router = useRouter();
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  const send = async () => {
    setMessage(null);
    setBusy(true);
    try {
      const data = new FormData();
      data.set("tenantId", tenantId);
      data.set("templateId", templateId);
      data.set("customerId", customerId);
      data.set("appointmentId", appointmentId);
      const result = await requestFormAction(null, data);
      if (!result.ok) setMessage({ tone: "error", text: tErrors(result.error) });
      else {
        setMessage({ tone: "success", text: t("sent") });
        router.refresh();
      }
    } catch {
      setMessage({ tone: "error", text: t("networkError") });
    } finally {
      setBusy(false);
    }
  };

  const onSite = async () => {
    setMessage(null);
    // Onglet ouvert tout de suite (sinon bloqué par le navigateur), rempli ensuite.
    const tab = window.open("about:blank", "_blank");
    setBusy(true);
    try {
      const result = await fillFormOnSiteAction(tenantId, { templateId, customerId, appointmentId });
      if (!result.ok || !result.data) {
        tab?.close();
        setMessage({ tone: "error", text: tErrors(result.ok ? "invalid" : result.error) });
        return;
      }
      const url = `/${locale}${result.data.path}`;
      if (tab) {
        tab.location.href = url;
        router.refresh();
      } else router.push(result.data.path);
    } catch {
      tab?.close();
      setMessage({ tone: "error", text: t("networkError") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <label className="block">
        <span className={ui.label}>{t("choose")}</span>
        <select
          value={templateId}
          onChange={(event) => setTemplateId(event.target.value)}
          className={ui.input}
        >
          {templates.map((template) => (
            <option key={template.id} value={template.id}>
              {template.title}
            </option>
          ))}
        </select>
      </label>
      {!hasEmail && <p className="text-sm text-ink-soft">{t("noEmail")}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || !templateId || !hasEmail}
          onClick={() => void send()}
          className={`${ui.secondaryButton} sm:w-auto`}
        >
          {t("send")}
        </button>
        <button
          type="button"
          disabled={busy || !templateId}
          onClick={() => void onSite()}
          className={`${ui.secondaryButton} sm:w-auto`}
        >
          {t("onSite")}
        </button>
      </div>
      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={message.tone === "error" ? ui.error : ui.success}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
