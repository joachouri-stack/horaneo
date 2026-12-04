import { getPlatformSetting } from "@/modules/settings";
import { SMS_GIFT } from "@/config/billing";
import { resumeCampaignsAction, suspendCampaignsAction } from "../../campagnes/actions";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, Section, SelectField, TextField } from "@/components/admin/fields";
import { WizardNav } from "@/components/admin/WizardNav";
import { ui } from "@/components/ui/styles";
import { pickLocalized } from "@/i18n/locales";
import { resolveLocale } from "@/i18n/translator";
import { adminQuery } from "@/lib/admin/mutation";
import { loadTenantOverview } from "@/lib/admin/tenant";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { listPlanOptions, listTenantOptions } from "@/modules/billing/options";
import { listSmsPacks } from "@/modules/billing/sms-packs";
import { setTenantOptionAction } from "../../options/actions";
import { getSubscription } from "@/modules/billing/subscriptions";
import { smsUsage } from "@/modules/messages/sms-usage";
import { connectState } from "@/modules/payments/connect";
import { formatPhone } from "@/modules/phone";
import { listPlans } from "@/modules/tenants/queries";
import { DELETION_DELAY_DAYS } from "@/modules/tenants/deletion";
import { GIFT_MONTHS_MAX } from "@/modules/billing/gift-months";
import { READINESS_KEYS, siteReadiness } from "@/modules/tenants/readiness";
import { getSiteSetup } from "@/modules/setup/site-setup";
import { Link } from "@/i18n/navigation";
import {
  addDomainAction,
  cancelDeletionAction,
  changePlanAction,
  giftMonthsAction,
  giftSmsAction,
  changeStatusAction,
  domainAction,
  requestSiteReviewAction,
  scheduleDeletionAction,
  sendStripeInviteAction,
  startSiteSetupAction,
} from "../actions";

/** Fiche d'un client : pack, statut, utilisation du mois, gérante, adresses du site. */
export default async function TenantOverviewPage({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/clients/[tenantId]">) {
  const { locale: rawLocale, tenantId } = await params;
  const locale = resolveLocale(rawLocale);
  const assistant = (await searchParams).assistant === "1";
  const [t, tStatus, overview, plans] = await Promise.all([
    getTranslations("admin.tenant.overview"),
    getTranslations("status"),
    loadTenantOverview(tenantId),
    adminQuery((tx) => listPlans(tx)),
  ]);
  const [subscription, tBilling, sms, optionRows] = await Promise.all([
    adminQuery((tx) => getSubscription(tx, tenantId)),
    getTranslations("admin.billing"),
    adminQuery(async (tx) => ({
      usage: await smsUsage(tx, tenantId),
      packs: await listSmsPacks(tx, tenantId),
    })),
    adminQuery(async (tx) => ({
      catalog: await listPlanOptions(tx, { all: true }),
      active: await listTenantOptions(tx, tenantId),
    })),
  ]);
  const { tenant, plan, domains, managers, usage, counts } = overview;
  // Abonnement payé par carte encore en cours : la carte continue d'être débitée.
  const liveSubscription =
    Boolean(subscription?.stripeSubscriptionId) &&
    !["canceled", "incomplete_expired", "none"].includes(subscription?.status ?? "none");
  const [readiness] = await adminQuery((tx) => siteReadiness(tx, [tenantId]));
  // Mise en route du site créé pour le client : questionnaire, validation.
  const setup = await adminQuery((tx) => getSiteSetup(tx, tenantId));
  const tSetup = await getTranslations("admin.tenant.setup");
  const tReady = await getTranslations("admin.tenant.ready");
  const tTodo = await getTranslations("admin.dashboard.todo");
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  /** Où compléter chaque point de la liste de contrôle. */
  const readyHref: Record<(typeof READINESS_KEYS)[number], string> = {
    logo: `/admin/clients/${tenantId}/logo`,
    services: `/admin/clients/${tenantId}/prestations`,
    team: `/admin/clients/${tenantId}/equipe`,
    hours: `/admin/clients/${tenantId}/horaires`,
    manager: `/admin/clients/${tenantId}/entreprises`,
  };
  const limits = plan.limits;
  const shownOptions = optionRows.catalog.filter((option) => {
    const active = optionRows.active.some((item) => item.option.id === option.id);
    const granted = Object.entries(option.features).filter(([, on]) => on);
    // Fonctions de l'option toutes comprises dans le pack (une option sans fonction n'en apporte aucune).
    const extra = granted.some(([key]) => !plan.features[key as keyof typeof plan.features]);
    const included = granted.length > 0 && !extra;
    return option.priceCents !== null ? !included || active : active && extra;
  });
  // Pays et devise en toutes lettres plutôt qu'en codes (FR, EUR).
  const regionName = new Intl.DisplayNames(locale, { type: "region" });
  const currencyName = new Intl.DisplayNames(locale, { type: "currency" });
  // Plafond des campagnes e-mail par client (réglages de la plateforme).
  const tCampaigns = await getTranslations("admin.campaigns");
  const campaignCap = Number(await adminQuery((tx) => getPlatformSetting(tx, "campaign_monthly_cap")));
  const usageLine = (used: number, limit: number | null | undefined) =>
    t("usageOf", { used, limit: limit === null || limit === undefined ? t("unlimited") : limit });
  const statusActions = (
    {
      // Site en création : la mise en ligne se fait depuis la liste de contrôle, en haut.
      draft: [],
      active: [{ action: "suspend", label: t("suspend"), hint: t("suspendHint") }],
      cancelled: [{ action: "suspend", label: t("suspend"), hint: t("suspendHint") }],
      suspended: [{ action: "reactivate", label: t("reactivate"), hint: t("activateHint") }],
      deleted: [],
    } as const
  )[tenant.status];

  return (
    <>
      <WizardNav tenantId={tenantId} current="domaine" active={assistant} />

      {/* Site en création : ce qui reste à faire avant la mise en ligne, chaque point menant au bon onglet. */}
      {tenant.status === "draft" && readiness && (
        <section aria-labelledby="pret" className={`${ui.card} space-y-4`}>
          <h2 id="pret" className="text-xl font-bold">
            {tReady("title")}
          </h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {READINESS_KEYS.map((key) => (
              <li key={key}>
                <Link
                  href={readyHref[key]}
                  className="flex min-h-11 items-center gap-3 rounded-[var(--radius-card)] border border-navy/10 px-4 py-2 font-semibold text-night hover:bg-ivory"
                >
                  <span
                    aria-hidden="true"
                    className={`flex size-6 shrink-0 items-center justify-center rounded-full text-sm font-bold ${readiness.done[key] ? "bg-success/15 text-[#1e6b48]" : "bg-coral/15 text-coral-dark"}`}
                  >
                    {readiness.done[key] ? "✓" : "!"}
                  </span>
                  <span className="flex-1">{tReady(`items.${key}`)}</span>
                  <span className="text-sm font-normal text-ink/70">
                    {readiness.done[key] ? tReady("done") : tReady("todo")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="text-ink/70">
            {readiness.missing.length === 0 ? tReady("allSet") : tReady("notYet")}
          </p>
          <ActionForm
            action={changeStatusAction}
            submitLabel={t("activate")}
            variant="primary"
            successMessage={t("activated")}
            confirm={
              readiness.missing.length === 0
                ? t("activateConfirm", { name: tenant.name })
                : t("activateConfirmMissing", {
                    name: tenant.name,
                    missing: list.format(readiness.missing.map((key) => tTodo(`missing.${key}`))),
                  })
            }
          >
            <Hidden values={{ tenantId, statusAction: "activate" }} />
          </ActionForm>
        </section>
      )}
      {tenant.status !== "draft" && counts.members === 0 && (
        <p role="status" className={ui.error}>
          {t("noMembers")}{" "}
          <Link href={`/admin/clients/${tenantId}/equipe`} className="font-semibold underline">
            {tReady("items.team")} →
          </Link>
        </p>
      )}

      {/* Mise en route : la carte n'apparaît que si un suivi est ouvert (repliée une fois le site validé). */}
      {setup && (
        <Section title={tSetup("title")} collapsible={Boolean(setup.approvedAt)}>
          <div className="space-y-4">
            <p>
              {setup.submittedAt
                ? tSetup("submittedAt", { date: formatDateTime(setup.submittedAt, locale) })
                : tSetup("notSubmitted")}
            </p>
            {setup.submittedAt && (
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
                {(["activity", "services", "hours", "style", "domain", "links", "notes"] as const)
                  .filter((key) => setup.answers[key])
                  .map((key) => (
                    <div key={key} className="contents">
                      <dt className="font-semibold text-night">{tSetup(`fields.${key}`)}</dt>
                      <dd className="whitespace-pre-line">{setup.answers[key]}</dd>
                    </div>
                  ))}
              </dl>
            )}
            {setup.approvedAt ? (
              <p className={ui.success}>
                {tSetup("approvedAt", { date: formatDateTime(setup.approvedAt, locale) })}
              </p>
            ) : (
              <>
                {setup.reviewRequestedAt && (
                  <p className="text-ink/70">
                    {tSetup("waiting", { date: formatDateTime(setup.reviewRequestedAt, locale) })}
                  </p>
                )}
                <ActionForm
                  action={requestSiteReviewAction}
                  submitLabel={
                    setup.reviewRequestedAt ? tSetup("requestReviewAgain") : tSetup("requestReview")
                  }
                  variant={setup.reviewRequestedAt ? "secondary" : "primary"}
                >
                  <Hidden values={{ tenantId }} />
                </ActionForm>
              </>
            )}
          </div>
        </Section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          title={t("status")}
          aside={
            <span className="text-sm text-ink/70">
              {t("created", { date: formatDate(tenant.createdAt, locale) })}
            </span>
          }
        >
          <p className="mb-4 font-semibold">{tStatus(tenant.status)}</p>
          {statusActions.map((item) => (
            <ActionForm
              key={item.action}
              action={changeStatusAction}
              submitLabel={item.label}
              confirm={
                item.action === "suspend"
                  ? t(liveSubscription ? "suspendConfirmBilling" : "suspendConfirm", { name: tenant.name })
                  : undefined
              }
              successMessage={item.action === "suspend" ? t("suspended") : t("reactivated")}
              variant={item.action === "suspend" ? "secondary" : "primary"}
            >
              <Hidden values={{ tenantId, statusAction: item.action }} />
              <p className="text-sm text-ink/70">{item.hint}</p>
            </ActionForm>
          ))}
          {tenant.phone && <p className="mt-4 text-sm text-ink/70">{formatPhone(tenant.phone)}</p>}
          {/* Pays, fuseau horaire et devise : rarement utiles, repliés. */}
          <details className="mt-2 text-sm text-ink/70">
            <summary className="hn-summary flex min-h-11 cursor-pointer items-center font-medium text-night">
              {t("moreInfo")}
            </summary>
            <p className="pb-1">
              {t("countryTimezone", {
                country: regionName.of(tenant.country) ?? tenant.country,
                timezone: tenant.timezone,
                currency: currencyName.of(tenant.currency) ?? tenant.currency,
              })}
            </p>
          </details>
          {/* Aucun suivi de mise en route : un simple lien pour en ouvrir un. */}
          {!setup && (
            <ActionForm
              action={startSiteSetupAction}
              submitLabel={tSetup("start")}
              variant="link"
              className="mt-2"
            >
              <Hidden values={{ tenantId }} />
            </ActionForm>
          )}
        </Section>

        <Section title={t("plan")}>
          <ActionForm
            action={changePlanAction}
            submitLabel={t("changePlan")}
            confirm={t("changePlanConfirm", { name: tenant.name })}
            successMessage={t("planChanged")}
            variant="secondary"
          >
            <Hidden values={{ tenantId }} />
            <SelectField
              name="planCode"
              label={t("currentPlan")}
              defaultValue={plan.code}
              options={plans.map((item) => ({
                value: item.code,
                label: item.isPublic
                  ? pickLocalized(item.name, locale)
                  : t("planNotOnSale", { name: pickLocalized(item.name, locale) }),
              }))}
              hint={t("changePlanHint")}
            />
          </ActionForm>
          <div className="mt-4 border-t border-navy/10 pt-4 text-sm">
            <p className="font-semibold">{t("subscription")}</p>
            {subscription?.stripeSubscriptionId ? (
              <p className="text-ink/80">
                {tBilling.has(`statuses.${subscription.status}` as "statuses.active")
                  ? tBilling(`statuses.${subscription.status}` as "statuses.active")
                  : subscription.status}
                {subscription.currentPeriodEnd &&
                  ` · ${tBilling("nextOn", { date: formatDate(subscription.currentPeriodEnd, locale) })}`}
                {subscription.commitmentEndsAt &&
                  ` · ${tBilling("commitment", { date: formatDate(subscription.commitmentEndsAt, locale) })}`}
                {subscription.withCommitment === false && ` · ${tBilling("noCommitment")}`}
                {subscription.cancelAt &&
                  ` · ${tBilling("cancelAt", { date: formatDate(subscription.cancelAt, locale) })}`}
              </p>
            ) : (
              <p className="text-ink/70">{t("subscriptionNone")}</p>
            )}
            {/* Geste commercial : mois offerts (crédit Stripe), seulement avec un abonnement par carte. */}
            <div className="mt-4 border-t border-navy/10 pt-4">
              <p className="font-semibold">{t("gift.title")}</p>
              {liveSubscription ? (
                <ActionForm
                  action={giftMonthsAction}
                  submitLabel={t("gift.submit")}
                  confirm={t("gift.confirm", { name: tenant.name })}
                  successMessage={t("gift.done")}
                  variant="secondary"
                  className="mt-2 space-y-3"
                >
                  <Hidden values={{ tenantId }} />
                  <p className="text-ink/70">{t("gift.hint")}</p>
                  <SelectField
                    name="months"
                    label={t("gift.months")}
                    defaultValue="1"
                    options={Array.from({ length: GIFT_MONTHS_MAX }, (_, index) => ({
                      value: String(index + 1),
                      label: t("gift.monthsOption", { count: index + 1 }),
                    }))}
                  />
                </ActionForm>
              ) : (
                <p className="text-ink/70">{t("gift.needsSubscription")}</p>
              )}
            </div>
            {subscription?.paymentFailedAt && (
              <p className="font-semibold text-coral-dark">
                {tBilling("failedOn", { date: formatDate(subscription.paymentFailedAt, locale) })}
              </p>
            )}
          </div>
        </Section>

        {/* Options à la carte : les fonctions passent par les packs. Seules les options avec un tarif
            (Admin → Options) sont proposées, sauf si son pack les comprend déjà ; une ancienne option
            sans tarif reste visible tant qu'elle est active et apporte plus que le pack (pour la retirer). */}
        {/* Toute la largeur sur ordinateur, liste sur deux colonnes : pas de grand vide à côté. */}
        {shownOptions.length > 0 && (
          <div className="lg:col-span-2">
            <Section title={t("options")}>
              <p className="mb-3 text-sm text-ink/70">{t("optionsHint")}</p>
              <ul className="grid lg:grid-cols-2 lg:gap-x-8">
                {shownOptions.map((option) => {
                  const row = optionRows.active.find((item) => item.option.id === option.id);
                  const name = pickLocalized(option.name, locale);
                  return (
                    <li
                      key={option.id}
                      className="flex items-center justify-between gap-3 border-b border-navy/10 py-3"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-night">{name}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink/70">
                          {/* État en un coup d'œil : activée (vert) ou non (gris). */}
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[0.8125rem] font-semibold ${
                              row ? "bg-success-soft text-success-ink" : "bg-navy/5 text-ink/70"
                            }`}
                          >
                            {row ? t("optionActive") : t("optionInactive")}
                          </span>
                          <span>
                            {option.priceCents === null
                              ? t("optionNoPrice")
                              : t("optionPrice", {
                                  amount: formatMoney(option.priceCents, option.currency, locale),
                                })}
                            {row?.stripeSubscriptionItemId && ` · ${t("optionBilled")}`}
                          </span>
                        </span>
                      </span>
                      {/* Nouvelle clé après le changement : pas de bandeau, l'étiquette suffit. */}
                      <ActionForm
                        key={row ? "on" : "off"}
                        action={setTenantOptionAction}
                        submitLabel={row ? t("optionOff") : t("optionOn")}
                        variant={row ? "dangerOutline" : "secondary"}
                        confirm={
                          row
                            ? t("optionOffConfirm", { name, tenant: tenant.name })
                            : liveSubscription && option.priceCents !== null
                              ? t("optionOnConfirm", {
                                  name,
                                  tenant: tenant.name,
                                  amount: formatMoney(option.priceCents, option.currency, locale),
                                })
                              : undefined
                        }
                      >
                        <Hidden values={{ tenantId, code: option.code, active: row ? "no" : "yes" }} />
                      </ActionForm>
                    </li>
                  );
                })}
              </ul>
            </Section>
          </div>
        )}

        <details className={`${ui.card} lg:col-span-2`}>
          <summary className="hn-summary cursor-pointer py-1.5 text-xl font-bold">{t("usage")}</summary>
          <div className="mt-4">
            <dl className="grid grid-cols-2 gap-4">
              {[
                {
                  label: t("onlineBookings"),
                  value: usageLine(usage?.onlineBookings ?? 0, limits.onlineBookingsPerMonth),
                },
                { label: t("services"), value: usageLine(counts.services, limits.services) },
                { label: t("members"), value: usageLine(counts.members, limits.members) },
                { label: t("photos"), value: usageLine(counts.photos, limits.photos) },
                { label: t("smsQuota"), value: usageLine(sms.usage?.used ?? 0, limits.smsPerMonth) },
                { label: t("smsFromPacks"), value: String(sms.usage?.fromPacks ?? 0) },
                { label: t("smsPacksRemaining"), value: String(sms.usage?.packsRemaining ?? 0) },
                { label: t("emailsSent"), value: String(usage?.emailsSent ?? 0) },
                { label: t("campaignEmails"), value: usageLine(usage?.campaignEmailsSent ?? 0, campaignCap) },
              ].map((item) => (
                <div key={item.label}>
                  <dt className="text-sm text-ink/70">{item.label}</dt>
                  <dd className="text-xl font-bold text-night">{item.value}</dd>
                </div>
              ))}
            </dl>
            {/* Campagnes e-mail : suspendues (plaintes, adresses invalides, décision de l'équipe) ou non. */}
            <div className="mt-6 space-y-2 border-t border-hairline pt-4">
              <h3 className="font-bold">{t("campaignsTitle")}</h3>
              <p className="text-ink/80">
                {tenant.campaignsSuspendedAt
                  ? t("campaignsSuspended", {
                      date: formatDate(tenant.campaignsSuspendedAt, locale),
                      reason: tCampaigns(`reason.${tenant.campaignsSuspendedReason ?? "admin"}`),
                    })
                  : t("campaignsActive")}
              </p>
              <ActionForm
                action={tenant.campaignsSuspendedAt ? resumeCampaignsAction : suspendCampaignsAction}
                submitLabel={tCampaigns(tenant.campaignsSuspendedAt ? "resume" : "suspend")}
                variant="secondary"
                confirm={tCampaigns(tenant.campaignsSuspendedAt ? "resumeConfirm" : "suspendConfirm", {
                  name: tenant.name,
                })}
                className="flex flex-wrap items-center gap-x-6 gap-y-3"
              >
                <Hidden values={{ tenantId }} />
                <Link href="/admin/campagnes" className="font-semibold text-night underline">
                  {t("campaignsSee")}
                </Link>
              </ActionForm>
            </div>
            {/* Geste commercial : SMS offerts (recharge gratuite), pour ce client seulement. */}
            <ActionForm
              action={giftSmsAction}
              submitLabel={t("smsGift.submit")}
              confirm={t("smsGift.confirm", { name: tenant.name })}
              successMessage={t("smsGift.done")}
              variant="secondary"
              className="mt-6 space-y-3 border-t border-hairline pt-4"
            >
              <Hidden values={{ tenantId }} />
              <h3 className="font-bold">{t("smsGift.title")}</h3>
              <p className="text-ink/70">{t("smsGift.hint")}</p>
              <div className="max-w-48">
                <TextField
                  name="count"
                  type="number"
                  inputMode="numeric"
                  label={t("smsGift.count")}
                  defaultValue={SMS_GIFT.default}
                  required
                />
              </div>
            </ActionForm>
            {sms.packs.length > 0 && (
              <div className="mt-4 border-t border-navy/10 pt-4 text-sm">
                <p className="font-semibold">{t("smsPacks")}</p>
                <ul className="mt-1 space-y-1 text-ink/80">
                  {sms.packs.map((pack) => (
                    <li key={pack.id}>
                      {t("smsPackLine", {
                        date: pack.paidAt ? formatDate(pack.paidAt, locale) : "",
                        count: pack.quantity,
                        amount:
                          pack.priceCents > 0
                            ? formatMoney(pack.priceCents, pack.currency, locale)
                            : t("smsGift.free"),
                        remaining: pack.remaining,
                        status: pack.status,
                      })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </details>

        <Section title={t("businesses")}>
          <ul className="space-y-3">
            {overview.businesses.map((business) => {
              const stripe = connectState(business, plan.features);
              return (
                <li key={business.id} className="space-y-2">
                  <div>
                    <p className="font-semibold">{business.name}</p>
                    <p className="text-sm text-ink/70">
                      {[business.siret, t(`stripeState.${stripe}`)].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  {/* Compte à ouvrir ou à terminer : c'est la gérante qui le fait, on lui envoie le lien. */}
                  {(stripe === "not_started" || stripe === "incomplete") && (
                    <ActionForm
                      action={sendStripeInviteAction}
                      submitLabel={t("stripeInvite")}
                      variant="secondary"
                    >
                      <Hidden values={{ tenantId, businessId: business.id }} />
                      <p className="text-sm text-ink/70">{t("stripeInviteHint")}</p>
                    </ActionForm>
                  )}
                </li>
              );
            })}
          </ul>
        </Section>

        <Section title={t("managers")}>
          <ul className="space-y-2">
            {managers.map((manager) => (
              <li key={manager.id}>
                {manager.name && <p className="font-semibold">{manager.name}</p>}
                <p className={manager.name ? "text-sm text-ink/70" : "font-semibold"}>{manager.email}</p>
                {overview.businesses.length > 1 && (
                  <p className="text-sm text-ink/70">
                    {t("managerOf", {
                      name:
                        overview.businesses.find((business) => business.id === manager.businessId)?.name ??
                        t("allBusinesses"),
                    })}
                  </p>
                )}
                <p className="text-sm text-ink/70">
                  {manager.lastLoginAt
                    ? t("lastLogin", { date: formatDateTime(manager.lastLoginAt, locale, tenant.timezone) })
                    : t("neverLoggedIn")}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      <section id="domaines" className={ui.card}>
        <h2 className="mb-4 text-xl font-bold">{t("domains")}</h2>
        <ul className="divide-y divide-navy/10">
          {domains.map((domain) => (
            <li key={domain.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-semibold">{domain.hostname}</p>
                <p className="text-sm text-ink/70">
                  {domain.isPrimary ? `${t("primary")} · ` : ""}
                  {t(domain.status)}
                </p>
              </div>
              {domain.type === "custom" && (
                <div className="flex flex-wrap gap-4">
                  {domain.status !== "active" && (
                    <ActionForm
                      action={domainAction}
                      submitLabel={t("markActive")}
                      confirm={t("markActiveConfirm", { host: domain.hostname })}
                      successMessage={t("domainActivated", { host: domain.hostname })}
                      variant="link"
                      className=""
                    >
                      <Hidden values={{ tenantId, domainId: domain.id, operation: "activate" }} />
                    </ActionForm>
                  )}
                  {domain.status === "active" && !domain.isPrimary && (
                    <ActionForm
                      action={domainAction}
                      submitLabel={t("makePrimary")}
                      successMessage={t("primaryChanged", { host: domain.hostname })}
                      variant="link"
                      className=""
                    >
                      <Hidden values={{ tenantId, domainId: domain.id, operation: "primary" }} />
                    </ActionForm>
                  )}
                  <ActionForm
                    action={domainAction}
                    submitLabel={t("removeDomain")}
                    successMessage={t("domainRemoved", { host: domain.hostname })}
                    variant="danger"
                    className=""
                    confirm={t("removeDomainConfirm", { host: domain.hostname })}
                  >
                    <Hidden values={{ tenantId, domainId: domain.id, operation: "remove" }} />
                  </ActionForm>
                </div>
              )}
              {domain.type === "subdomain" && !domain.isPrimary && (
                <ActionForm
                  action={domainAction}
                  submitLabel={t("makePrimary")}
                  successMessage={t("primaryChanged", { host: domain.hostname })}
                  variant="link"
                  className=""
                >
                  <Hidden values={{ tenantId, domainId: domain.id, operation: "primary" }} />
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
        {plan.features.customDomain ? (
          // Un bouton ; le formulaire d'ajout s'ouvre au toucher.
          <details className="group mt-4">
            <summary
              className={`${ui.secondaryButton} cursor-pointer list-none group-open:hidden sm:w-auto [&::-webkit-details-marker]:hidden`}
            >
              + {t("addDomainButton")}
            </summary>
            <ActionForm
              action={addDomainAction}
              submitLabel={t("addDomain")}
              successMessage={t("domainAdded")}
              variant="secondary"
              resetOnSuccess
              className="space-y-3 rounded-xl border border-accent-line p-4"
            >
              <Hidden values={{ tenantId }} />
              <TextField
                name="hostname"
                label={t("addDomain")}
                placeholder={t("domainPlaceholder")}
                hint={t("markActiveHint")}
              />
            </ActionForm>
          </details>
        ) : (
          <p className="mt-4 text-sm text-ink/70">{t("noCustomDomain")}</p>
        )}
      </section>

      {/* Suppression définitive : programmée, annulable pendant le délai, puis données effacées. */}
      <section aria-labelledby="suppression" className={`${ui.card} space-y-3 border-danger/30`}>
        <h2 id="suppression" className="text-xl font-bold text-danger">
          {t("deletion.title")}
        </h2>
        {tenant.status === "deleted" ? (
          tenant.deletionScheduledAt ? (
            <>
              <p>{t("deletion.scheduled", { date: formatDate(tenant.deletionScheduledAt, locale) })}</p>
              <ActionForm
                action={cancelDeletionAction}
                submitLabel={t("deletion.cancel")}
                successMessage={t("deletion.cancelled")}
                variant="secondary"
              >
                <Hidden values={{ tenantId }} />
              </ActionForm>
            </>
          ) : (
            <p>{t("deletion.erased")}</p>
          )
        ) : (
          <ActionForm
            action={scheduleDeletionAction}
            submitLabel={t("deletion.submit")}
            successMessage={t("deletion.done")}
            variant="danger"
            confirm={t("deletion.confirm", { name: tenant.name, days: DELETION_DELAY_DAYS })}
            className="space-y-3"
          >
            <Hidden values={{ tenantId }} />
            <p className="text-sm text-ink/80">{t("deletion.explain", { days: DELETION_DELAY_DAYS })}</p>
            {liveSubscription && <p className="text-sm font-semibold text-danger">{t("deletion.billing")}</p>}
            <TextField
              name="confirmName"
              label={t("deletion.typeName", { name: tenant.name })}
              autoComplete="off"
              required
            />
          </ActionForm>
        )}
      </section>
    </>
  );
}
