import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, Section, TextArea, TextField } from "@/components/admin/fields";
import { managerPage } from "@/lib/manager/page";
import { listTenantRequests } from "@/modules/requests/update-requests";
import { env } from "@/config/env";
import { getPlatformSetting } from "@/modules/settings";
import { createRequestAction } from "../../actions";

/** Demandes de modification (logo, couleurs, textes) envoyées à l'administratrice. */
export default async function RequestsPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/plus/demandes">) {
  const page = await managerPage(params, "site");
  const t = await getTranslations("manager.requests");
  const [requests, whatsappSetting] = await page.db((tx) =>
    Promise.all([listTenantRequests(tx, page.tenantId), getPlatformSetting(tx, "whatsapp_number")]),
  );
  // Contact direct par WhatsApp : numéro réglé dans l'admin, sinon celui de l'assistance.
  const whatsapp = (String(whatsappSetting) || env().SUPPORT_WHATSAPP || "").replace(/\D/g, "");
  const whatsappHref = whatsapp
    ? `https://wa.me/${whatsapp}?text=${encodeURIComponent(t("whatsappMessage", { name: page.tenant.name }))}`
    : null;
  return (
    <div className="space-y-6">
      <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
        {t("title")}
      </h1>
      <Section title={t("send")}>
        <p className="mb-4 text-ink/70">{t("intro")}</p>
        <ActionForm action={createRequestAction} submitLabel={t("send")} resetOnSuccess>
          <Hidden values={{ tenantId: page.tenantId }} />
          <TextField name="subject" label={t("subject")} required />
          <TextArea name="message" label={t("message")} rows={5} required />
        </ActionForm>
        {whatsappHref && (
          <div className="mt-5 flex flex-col gap-3 border-t border-hairline pt-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-ink/70">{t("whatsappHint")}</p>
            <a
              href={whatsappHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#25d366] px-5 font-medium text-[#0b3d1f] transition hover:brightness-95"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="currentColor">
                <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2m0 18.2a8.2 8.2 0 0 1-4.2-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2m4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7a2.8 2.8 0 0 0 1.8-1.3 2.3 2.3 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3" />
              </svg>
              {t("whatsapp")}
            </a>
          </div>
        )}
      </Section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">{t("history")}</h2>
        {requests.length === 0 ? (
          <p className="text-ink/70">{t("none")}</p>
        ) : (
          <ul className="space-y-2">
            {requests.map((request) => (
              <li key={request.id} className="rounded-[var(--radius-card)] bg-white p-4 shadow-sm">
                <div className="flex justify-between gap-3">
                  <p className="font-semibold">{request.subject}</p>
                  <span className="text-sm text-ink/70">{t(`status.${request.status}`)}</span>
                </div>
                <p className="mt-1 whitespace-pre-line text-sm text-ink/80">{request.message}</p>
                <p className="mt-1 text-[0.8125rem] text-ink/70">{page.fmt.short(request.createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
