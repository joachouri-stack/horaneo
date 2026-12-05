import { platformEmailsThisMonth } from "@/modules/campaigns/quota";
import { AdminSubNav } from "@/components/admin/AdminSubNav";
import { listTenants } from "@/modules/tenants/queries";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { PushSettings } from "@/components/manager/PushSettings";
import { vapidPublicKey } from "@/lib/push/send";
import {
  ChipCheckboxes,
  Hidden,
  Section,
  SelectField,
  TextArea,
  TextField,
  ToggleField,
  ToggleSection,
} from "@/components/admin/fields";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { FEATURE_KEYS } from "@/modules/billing/admin";
import { resolveLocale } from "@/i18n/translator";
import { adminQuery } from "@/lib/admin/mutation";
import { requireAdmin } from "@/lib/auth/session";
import { centsToInput } from "@/lib/format";
import { getPlatformSetting } from "@/modules/settings";
import { env, publicAppUrl } from "@/config/env";
import { recentEmails } from "@/modules/messages/health";
import { demoTenantWarning } from "@/modules/site/demo";
import { listShowcase, SHOWCASE_MAX, SHOWCASE_QUOTE_MAX } from "@/modules/showcase/showcase";
import { addShowcaseAction, removeShowcaseAction, saveSettingsAction } from "./actions";

const TABS = ["prix", "site", "messages", "technique"] as const;
type Tab = (typeof TABS)[number];

/** Repli « Plus d'options » : réglages rares, toujours envoyés avec le formulaire. */
function MoreOptions({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <details className="group/opts rounded-xl bg-mist-50 px-4">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between font-medium text-night [&::-webkit-details-marker]:hidden">
        {label}
        <span aria-hidden="true" className="text-ink/50 transition group-open/opts:rotate-180">
          ▾
        </span>
      </summary>
      <div className="grid gap-4 pb-4 sm:grid-cols-2">{children}</div>
    </details>
  );
}

/**
 * Réglages généraux, en quatre onglets : prix et abonnement, site commercial, messages
 * automatiques, technique. Chaque onglet est un formulaire à part : l'enregistrer ne
 * modifie que ses propres réglages.
 */
export default async function SettingsPage({ params, searchParams }: PageProps<"/[locale]/admin/reglages">) {
  const locale = resolveLocale((await params).locale);
  setRequestLocale(locale);
  await requireAdmin(locale);
  const query = await searchParams;
  const tab: Tab = TABS.find((value) => value === query.onglet) ?? "prix";
  const [t, tCommon, tPlans, tIntro] = await Promise.all([
    getTranslations("admin.settings"),
    getTranslations("common"),
    getTranslations("admin.plans"),
    getTranslations("admin.intro"),
  ]);
  const s = await adminQuery(async (tx) => {
    const keys = [
      "prices_display",
      "vat_rate_percent",
      "commitment_months",
      "yearly_free_months",
      "price_change_notice_days",
      "sms_pack_size",
      "sms_pack_price_cents",
      "sms_warning_percent",
      "campaign_monthly_cap",
      "campaign_daily_cap",
      "brevo_monthly_emails",
      "brevo_warning_percent",
      "campaign_max_per_day",
      "go_live_delay_days",
      "trial_days",
      "referral_reward_months",
      "chatbot_model",
      "deposit_commission_percent",
      "replaced_asset_retention_days",
      "sms_reminder_time",
      "email_reminder_hours_before",
      "daily_summary_time",
      "monthly_summary_time",
      "birthday_message_time",
      "winback_message_time",
      "attendance_reminder_time",
      "weekly_summary_time",
      "legal_infrastructure",
      "social_youtube",
      "social_tiktok",
      "social_instagram",
      "social_facebook",
      "trustpilot_url",
      "whatsapp_number",
      "whatsapp_message",
      "demo_tenant_id",
      "demo_url",
    ] as const;
    return Object.fromEntries(
      await Promise.all(keys.map(async (key) => [key, await getPlatformSetting(tx, key)])),
    ) as Record<(typeof keys)[number], string | number>;
  });
  const [soon, noCommitment, yearlyEnabled, solutions] = await adminQuery(
    async (tx) =>
      [
        await getPlatformSetting(tx, "features_soon"),
        await getPlatformSetting(tx, "offer_no_commitment"),
        await getPlatformSetting(tx, "yearly_billing_enabled"),
        await getPlatformSetting(tx, "solutions"),
      ] as const,
  );
  // Données propres à l'onglet du site commercial.
  const [demoChoices, showcase] =
    tab === "site"
      ? await adminQuery(async (tx) => [await listTenants(tx), await listShowcase(tx)] as const)
      : [[], []];

  // Onglet des messages : derniers e-mails de la file, pour vérifier qu'ils partent.
  const emails = tab === "messages" ? await adminQuery((tx) => recentEmails(tx)) : [];
  // E-mails du mois (forfait Brevo) : messages automatiques et campagnes.
  const emailUsage =
    tab === "messages" ? await adminQuery((tx) => platformEmailsThisMonth(tx, new Date())) : null;
  // Garde-fou : le site de démonstration ne doit pas être celui d'un vrai salon.
  const demoWarning = await adminQuery((tx) => demoTenantWarning(tx));
  const tEmail = await getTranslations("admin.settings.emailCheck");
  const tPush = await getTranslations("manager.notifications.push");
  /** Libellé d'un modèle ou d'une raison connus ; sinon le code tel quel. */
  const known = (group: "templates" | "reasons", code: string) => {
    // Un point sépare les niveaux des traductions : « customer.confirmation » y est « customer_confirmation ».
    const key = `${group}.${code.replaceAll(".", "_")}` as Parameters<typeof tEmail>[0];
    return tEmail.has(key) ? tEmail(key) : code;
  };
  const config = env();
  const dateTime = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Paris",
  });
  const STATE_TONE: Record<string, string> = {
    sent: "bg-[#e3f4ee] text-[#1f7a5f]",
    queued: "bg-mist-50 text-ink-soft",
    retrying: "bg-[#fdf1e0] text-[#8a5212]",
    skipped: "bg-mist-50 text-ink-soft",
    failed: "bg-[#fbe8ee] text-[#9c3458]",
    blocked_quota: "bg-[#fdf1e0] text-[#8a5212]",
  };

  const field = (
    name: Exclude<keyof typeof s, "sms_pack_price_cents" | "demo_url" | "demo_tenant_id">,
    type = "number",
    hint?: string,
  ) => <TextField name={name} type={type} label={t(name)} defaultValue={s[name]} hint={hint} required />;
  /** Formulaire d'un onglet ; `switches` : ses cases (une case décochée n'est pas envoyée). */
  const tabForm = (children: React.ReactNode, switches: string[] = []) => (
    <ActionForm
      action={saveSettingsAction}
      submitLabel={tCommon("save")}
      successMessage={t("saved")}
      stickySubmit
      // Au-dessus de la barre du bas sur téléphone (comme dans l'espace gérante).
      stickyBottomClass="bottom-[calc(4rem+1px+env(safe-area-inset-bottom))] lg:bottom-0"
      className="space-y-6"
    >
      {switches.map((name) => (
        <input key={name} type="hidden" name="switches" value={name} />
      ))}
      {children}
    </ActionForm>
  );
  // Formule sans engagement : utile seulement avec une durée d'engagement (sinon la valeur est gardée).
  const withCommitment = Number(s.commitment_months) > 0;

  return (
    <main id="contenu" className="mx-auto max-w-3xl space-y-6 px-4 py-8 lg:mx-0 lg:px-8">
      <h1 className="text-3xl font-extrabold">{t("title")}</h1>
      <AdminSubNav group="settings" current="/admin/reglages" intro={tIntro("settings")} />

      {demoWarning && (
        <div role="alert" className={ui.warning}>
          <p className="font-medium">{t("demoWarning.title", { name: demoWarning.name })}</p>
          <p className="mt-1">
            {[
              demoWarning.ownDomain && t("demoWarning.domain", { domain: demoWarning.ownDomain }),
              demoWarning.paying && t("demoWarning.paying"),
              demoWarning.smsBought && t("demoWarning.smsBought"),
            ]
              .filter(Boolean)
              .join(" ")}{" "}
            {t("demoWarning.effects")}
          </p>
          {tab !== "site" && (
            <Link
              href={{ pathname: "/admin/reglages", query: { onglet: "site" } }}
              className="mt-2 inline-flex min-h-11 items-center font-medium underline"
            >
              {t("demoWarning.fix")}
            </Link>
          )}
        </div>
      )}

      {/* Onglets : une partie des réglages à la fois. */}
      <nav aria-label={t("tabsLabel")} className="flex rounded-xl bg-[#eceff5] p-1">
        {TABS.map((value) => (
          <Link
            key={value}
            href={{ pathname: "/admin/reglages", query: value === "prix" ? {} : { onglet: value } }}
            aria-current={tab === value ? "page" : undefined}
            className="flex min-h-11 flex-1 items-center justify-center rounded-lg px-1.5 text-center text-sm font-medium leading-tight text-ink-soft transition hover:text-night aria-[current=page]:bg-white aria-[current=page]:text-night aria-[current=page]:shadow-[0_1px_3px_rgba(15,24,48,.12)] sm:px-3 sm:text-[0.9375rem]"
          >
            {t(`tabs.${value}`)}
          </Link>
        ))}
      </nav>

      {tab === "prix" &&
        tabForm(
          <>
            <Section title={t("subscription")}>
              <div className="space-y-4">
                {field("trial_days", "number", t("trialHint"))}
                {field("commitment_months", "number", t("commitmentHint"))}
                {withCommitment && (
                  <ToggleField
                    name="offer_no_commitment"
                    label={t("offer_no_commitment")}
                    hint={t("offerNoCommitmentHint")}
                    defaultChecked={noCommitment}
                  />
                )}
                <ToggleSection
                  name="yearly_billing_enabled"
                  label={t("yearly_billing_enabled")}
                  defaultChecked={yearlyEnabled}
                >
                  {field("yearly_free_months", "number", t("yearlyHint"))}
                </ToggleSection>
              </div>
            </Section>
            <Section title={t("pricing")}>
              <div className="grid gap-4 sm:grid-cols-2">
                {field("vat_rate_percent", "number", t("vatHint"))}
                {field("deposit_commission_percent", "number", t("depositCommissionHint"))}
                {field("referral_reward_months", "number", t("referralHint"))}
              </div>
            </Section>
            <Section title={t("smsPack")}>
              <p className="mb-3 text-sm text-ink/70">{t("smsPackHint")}</p>
              <div className="grid grid-cols-2 gap-4">
                {field("sms_pack_size")}
                <TextField
                  name="sms_pack_price"
                  inputMode="decimal"
                  label={t("sms_pack_price")}
                  defaultValue={centsToInput(Number(s.sms_pack_price_cents))}
                  required
                />
              </div>
            </Section>
            <MoreOptions label={tCommon("moreOptions")}>
              <SelectField
                name="prices_display"
                label={t("prices_display")}
                defaultValue={String(s.prices_display)}
                hint={t("pricesDisplayHint")}
                options={[
                  { value: "TTC", label: t("pricesTtc") },
                  { value: "HT", label: t("pricesHt") },
                ]}
              />
              {field("price_change_notice_days", "number", t("priceChangeHint"))}
            </MoreOptions>
            {/* Options payantes à la carte (ex. rappels par SMS) : tarifs gérés sur leur propre page. */}
            <Link href="/admin/options" className={`${ui.card} flex items-center justify-between gap-3`}>
              <span>
                <span className="block font-semibold text-night">{t("optionsLink")}</span>
                <span className="block text-sm text-ink/70">{t("optionsLinkHint")}</span>
              </span>
              <span aria-hidden="true" className="text-navy/50">
                →
              </span>
            </Link>
          </>,
          withCommitment ? ["offer_no_commitment", "yearly_billing_enabled"] : ["yearly_billing_enabled"],
        )}

      {tab === "site" && (
        <>
          {tabForm(
            <>
              {/* Solutions : ouvertes à la souscription, « Disponible bientôt » ou en pause. */}
              <Section title={t("solutions")}>
                <p className="mb-3 text-sm text-ink/70">{t("solutionsHint")}</p>
                <div className="grid gap-4 sm:grid-cols-3">
                  {solutions.map((item) => (
                    <SelectField
                      key={item.code}
                      name={`solution_${item.code}`}
                      label={t(`solution.${item.code}`)}
                      defaultValue={item.status}
                      options={(["available", "soon", "hidden"] as const).map((status) => ({
                        value: status,
                        label: t(`solutionStatus.${status}`),
                      }))}
                    />
                  ))}
                </div>
                <div className="mt-4">{field("go_live_delay_days", "number", t("goLiveHint"))}</div>
              </Section>
              {/* Fonctions pas encore livrées : étiquette « Bientôt » sur le site commercial. */}
              <Section title={t("soon", { count: soon.length })} collapsible>
                <ChipCheckboxes
                  name="features_soon"
                  legend={t("soonHint")}
                  options={FEATURE_KEYS.map((key) => ({
                    value: key,
                    label: tPlans(`featureLabels.${key}`),
                  }))}
                  defaultValues={[...soon]}
                />
              </Section>
              <Section title={t("demo")} collapsible open={Boolean(demoWarning)}>
                <div className="space-y-4">
                  <SelectField
                    name="demo_tenant_id"
                    label={t("demo_tenant_id")}
                    hint={t("demoTenantHint")}
                    defaultValue={String(s.demo_tenant_id)}
                    options={[
                      { value: "", label: t("demoTenantNone") },
                      ...demoChoices
                        .filter((tenant) => tenant.status !== "deleted" && tenant.status !== "cancelled")
                        .map((tenant) => ({ value: tenant.id, label: `${tenant.name} (${tenant.slug})` })),
                    ]}
                  />
                  <TextField
                    name="demo_url"
                    type="url"
                    inputMode="url"
                    label={t("demo_url")}
                    hint={t("demoHint")}
                    defaultValue={String(s.demo_url)}
                  />
                </div>
              </Section>
              {/* Pages de la marque, affichées dans le pied de page du site commercial. */}
              <Section title={t("social")} collapsible>
                <p className="mb-3 text-sm text-ink/70">{t("socialHint")}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  {(["social_instagram", "social_facebook", "social_tiktok", "social_youtube"] as const).map(
                    (name) => (
                      <TextField
                        key={name}
                        name={name}
                        inputMode="url"
                        autoComplete="off"
                        label={t(name)}
                        defaultValue={String(s[name])}
                      />
                    ),
                  )}
                </div>
                <div className="mt-4">
                  <TextField
                    name="trustpilot_url"
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    label={t("trustpilot_url")}
                    hint={t("trustpilotHint")}
                    defaultValue={String(s.trustpilot_url)}
                  />
                </div>
              </Section>
              {/* Bulle WhatsApp en bas à droite du site commercial (masquée sans numéro). */}
              <Section title={t("whatsapp")} collapsible>
                <p className="mb-3 text-sm text-ink/70">{t("whatsappHint")}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    name="whatsapp_number"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    label={t("whatsapp_number")}
                    defaultValue={String(s.whatsapp_number)}
                  />
                  <TextField
                    name="whatsapp_message"
                    autoComplete="off"
                    label={t("whatsapp_message")}
                    hint={t("whatsappMessageHint")}
                    defaultValue={String(s.whatsapp_message)}
                  />
                </div>
              </Section>
            </>,
            ["features_soon"],
          )}

          {/* Bloc « Ils nous font confiance » de l'accueil : ses propres formulaires. */}
          <Section title={t("showcase.title", { count: showcase.length, max: SHOWCASE_MAX })} collapsible>
            <p className="mb-4 text-sm text-ink/70">{t("showcase.intro", { max: SHOWCASE_MAX })}</p>
            {showcase.length > 0 && (
              <ul className="mb-6 space-y-3">
                {showcase.map((entry) => (
                  <li
                    key={entry.id}
                    className="rounded-[var(--radius-card)] border-2 border-line bg-white p-4"
                  >
                    <p className="text-ink">{tCommon("quoted", { text: entry.quote })}</p>
                    <p className="mt-2 text-sm font-semibold text-night">
                      {entry.author} · {entry.name}
                    </p>
                    <p className="text-sm text-ink/70">
                      {[entry.activity, entry.url].filter(Boolean).join(" · ")}
                    </p>
                    <ActionForm
                      action={removeShowcaseAction}
                      submitLabel={t("showcase.remove")}
                      variant="danger"
                      confirm={t("showcase.removeConfirm", { name: entry.name })}
                      className="mt-2 space-y-2"
                    >
                      <Hidden values={{ id: entry.id }} />
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
            {showcase.length < SHOWCASE_MAX && (
              <ActionForm action={addShowcaseAction} submitLabel={t("showcase.add")} resetOnSuccess>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField name="name" label={t("showcase.name")} required />
                  <TextField
                    name="activity"
                    label={t("showcase.activity")}
                    hint={t("showcase.activityHint")}
                    required
                  />
                  <TextField
                    name="author"
                    label={t("showcase.author")}
                    hint={t("showcase.authorHint")}
                    required
                  />
                  <TextField
                    name="url"
                    type="url"
                    inputMode="url"
                    label={t("showcase.url")}
                    hint={t("showcase.urlHint")}
                  />
                </div>
                <TextArea
                  name="quote"
                  label={t("showcase.quote")}
                  hint={t("showcase.quoteHint")}
                  rows={3}
                  maxLength={SHOWCASE_QUOTE_MAX}
                  required
                />
              </ActionForm>
            )}
          </Section>
        </>
      )}

      {tab === "messages" && (
        <>
          {/* Ses propres appareils : une alerte avec un son sur ce téléphone ou cet ordinateur à chaque demande à traiter. */}
          <PushSettings
            scope="admin"
            publicKey={vapidPublicKey()}
            labels={{
              title: tPush("adminTitle"),
              intro: tPush("adminIntro"),
              enable: tPush("enable"),
              disable: tPush("disable"),
              test: tPush("test"),
              testSent: tPush("testSent"),
              on: tPush("on"),
              off: tPush("off"),
              denied: tPush("denied"),
              iosDenied: tPush("iosDenied"),
              unsupported: tPush("unsupported"),
              iosTitle: tPush("iosTitle"),
              iosStep1: tPush("iosStep1"),
              iosStep2: tPush("iosStep2"),
              iosStep3: tPush("iosStep3", { product: env().PRODUCT_NAME }),
              siteAppTitle: tPush("siteAppTitle", { product: env().PRODUCT_NAME }),
              // Adresse à ouvrir dans Safari, sans « https:// » (plus simple à lire et à taper).
              siteAppStep1: tPush("siteAppStep1", {
                url: `${publicAppUrl().replace(/^https?:\/\//, "")}/${locale}/admin`,
              }),
              working: tPush("working"),
              error: tPush("error"),
              sound: tPush("sound"),
              soundHint: tPush("adminSoundHint"),
              soundPhone: tPush("adminSoundPhone", { product: env().PRODUCT_NAME }),
              soundTry: tPush("soundTry"),
            }}
          />
        </>
      )}
      {tab === "messages" &&
        tabForm(
          <>
            <Section title={t("messagesCustomers")}>
              <p className="mb-3 text-sm text-ink/70">{t("messagesHint")}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {field("sms_reminder_time", "time")}
                {field("email_reminder_hours_before", "number", t("emailReminderHint"))}
                {field("birthday_message_time", "time")}
                {field("winback_message_time", "time")}
              </div>
            </Section>
            <Section title={t("messagesManagers")}>
              <div className="grid gap-4 sm:grid-cols-2">
                {field("daily_summary_time", "time")}
                {field("monthly_summary_time", "time")}
                {field("attendance_reminder_time", "time")}
                {field("weekly_summary_time", "time")}
                {field("sms_warning_percent", "number", t("smsWarningHint"))}
              </div>
            </Section>
            <Section title={t("campaigns")}>
              {emailUsage && (
                <p className="mb-3 text-sm text-ink/70">
                  {t("emailUsage", {
                    total: emailUsage.total,
                    messages: emailUsage.messages,
                    campaigns: emailUsage.campaigns,
                  })}{" "}
                  {emailUsage.percent !== null &&
                    t("emailUsagePlan", { plan: emailUsage.plan, percent: emailUsage.percent })}
                </p>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                {field("campaign_monthly_cap", "number", t("campaignMonthlyHint"))}
                {field("campaign_daily_cap", "number", t("campaignDailyHint"))}
                {field("campaign_max_per_day", "number", t("campaignMaxPerDayHint"))}
                {field("brevo_monthly_emails", "number", t("brevoPlanHint"))}
                {field("brevo_warning_percent", "number", t("brevoWarningHint"))}
              </div>
            </Section>
          </>,
        )}

      {tab === "messages" && (
        <Section title={t("emailCheck.title")}>
          <p className="mb-3 text-sm text-ink/70">
            {config.BREVO_API_KEY
              ? t("emailCheck.provider", {
                  from: config.EMAIL_FROM_ADDRESS ?? `no-reply@${config.MAIN_DOMAIN}`,
                })
              : t("emailCheck.noProvider")}
          </p>
          {emails.length === 0 ? (
            <p className="text-sm text-ink/70">{t("emailCheck.empty")}</p>
          ) : (
            <ul className="divide-y divide-hairline">
              {emails.map((email) => (
                <li key={email.id} className="space-y-1 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 text-sm font-medium text-night">
                      {known("templates", email.template)}
                      {email.tenantName && (
                        <span className="font-normal text-ink/70"> · {email.tenantName}</span>
                      )}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[0.8125rem] font-medium ${STATE_TONE[email.state] ?? ""}`}
                    >
                      {t(`emailCheck.states.${email.state}`)}
                    </span>
                  </div>
                  <p className="text-[0.8125rem] text-ink/70">
                    {dateTime.format(email.createdAt)}
                    {email.recipient && <> · {email.recipient}</>}
                  </p>
                  {email.error && email.state !== "sent" && (
                    <p className="break-words text-[0.8125rem] text-ink/80">
                      {known("reasons", email.error)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {tab === "technique" &&
        tabForm(
          <>
            <Section title={t("chatbot")}>
              {/* Chatbot des sites : modèle d'IA (qualité ou économie). */}
              <SelectField
                name="chatbot_model"
                label={t("chatbot_model")}
                defaultValue={String(s.chatbot_model)}
                hint={t("chatbotModelHint")}
                options={[
                  { value: "claude-opus-5-5", label: t("chatbotModels.opus") },
                  { value: "claude-sonnet-5-5", label: t("chatbotModels.sonnet") },
                  { value: "claude-haiku-5-5", label: t("chatbotModels.haiku") },
                ]}
              />
            </Section>
            <Section title={t("legal")}>
              <div className="space-y-4">
                {field("legal_infrastructure", "text", t("legalInfrastructureHint"))}
                {field("replaced_asset_retention_days", "number", t("photoRetentionHint"))}
              </div>
            </Section>
          </>,
        )}
    </main>
  );
}
