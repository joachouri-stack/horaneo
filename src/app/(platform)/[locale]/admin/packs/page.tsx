import { AdminSubNav } from "@/components/admin/AdminSubNav";
import { getLocale, getTranslations, setRequestLocale } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { ChipCheckboxes, Hidden, SelectField, TextField, ToggleField } from "@/components/admin/fields";
import { LimitField } from "@/components/admin/LimitField";
import { ui } from "@/components/ui/styles";
import { pickLocalized } from "@/i18n/locales";
import { resolveLocale } from "@/i18n/translator";
import { adminQuery } from "@/lib/admin/mutation";
import { requireAdmin } from "@/lib/auth/session";
import { centsToInput, formatMoney } from "@/lib/format";
import { Link } from "@/i18n/navigation";
import { getPlatformSetting } from "@/modules/settings";
import { FEATURE_CATEGORY, FEATURE_KEYS, planUsage } from "@/modules/billing/admin";
import { GRID_CATEGORIES } from "@/modules/billing/grid";
import { planAllowsBooking } from "@/modules/billing/features";
import { listPlans } from "@/modules/tenants/queries";
import { archivePlanAction, savePlanAction } from "./actions";

/** Limites d'un pack : 0 = non inclus, vide = illimité (les SMS ne sont jamais illimités). */
const LIMITS = [
  "pages",
  "onlineBookingsPerMonth",
  "customers",
  "members",
  "photos",
  "services",
  "documents",
  "documentStorageMb",
  "signatureRequestsPerMonth",
  // Quotas mensuels des outils intelligents.
  "aiChatConversations",
  "chatbotQuestions",
  "whatsappConversations",
  "aiTexts",
  "aiImages",
  "extraLanguages",
] as const;

/** Au-delà de ce nombre de fonctions, un thème est replié dans le formulaire d'un pack. */
const LONG_GROUP = 10;

/**
 * Packs : prix, limites et fonctions (réglages, jamais écrits dans le code). La page ne montre
 * que la liste ; le formulaire d'un pack s'ouvre à la demande (« Modifier » → ?modifier=<code>).
 */
export default async function PlansPage({ params, searchParams }: PageProps<"/[locale]/admin/packs">) {
  const locale = resolveLocale((await params).locale);
  setRequestLocale(locale);
  await requireAdmin(locale);
  const editing = (await searchParams).modifier;
  const [t, { plans, noticeDays, display }] = await Promise.all([
    getTranslations("admin.plans"),
    adminQuery(async (tx) => ({
      plans: await listPlans(tx),
      noticeDays: await getPlatformSetting(tx, "price_change_notice_days"),
      display: String(await getPlatformSetting(tx, "prices_display")),
    })),
  ]);
  const onSale = plans.filter((plan) => plan.isPublic);
  const old = plans.filter((plan) => !plan.isPublic);
  // Anciens packs : ce qui les retient encore (clients, changements prévus, pack de repli).
  const usages = new Map(
    await adminQuery(async (tx) =>
      Promise.all(old.map(async (plan) => [plan.id, await planUsage(tx, plan.id)] as const)),
    ),
  );
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "long" });

  const row = (plan: (typeof plans)[number]) => {
    const open = plan.code === editing;
    return (
      <li key={plan.id} id={`pack-${plan.code}`} className={ui.card}>
        {/* Même présentation pour chaque pack : le nom, puis le prix et le lien. */}
        <div className="space-y-1">
          <h2 className="text-xl font-bold text-night">{pickLocalized(plan.name, locale)}</h2>
          <span className="flex flex-wrap items-center gap-x-3 text-sm text-ink/70">
            {plan.priceCents > 0
              ? t("perMonth", {
                  price: formatMoney(plan.priceCents, plan.currency, locale, { cents: true }),
                  display,
                })
              : t("free")}
            {" · "}
            {plan.isPublic ? t("onSale") : t("notOnSale")}
            <Link
              href={
                open
                  ? "/admin/packs"
                  : `/admin/packs?modifier=${encodeURIComponent(plan.code)}#pack-${plan.code}`
              }
              scroll={false}
              className="inline-flex min-h-11 items-center font-semibold text-night underline"
            >
              {open ? t("close") : t("edit")}
            </Link>
          </span>
        </div>
        {/* Ancien pack : supprimable une fois qu'il n'est plus utilisé ; sinon, ce qui le retient. */}
        {!plan.isPublic &&
          ((usage) =>
            !usage ? null : usage.fallback ? (
              <p className={`${ui.warning} mt-3 text-sm`}>{t("fallbackNote")}</p>
            ) : usage.deletable ? (
              <div className="mt-3">
                <ActionForm
                  action={archivePlanAction}
                  submitLabel={t("delete")}
                  variant="dangerOutline"
                  confirm={t("deleteConfirm")}
                >
                  <Hidden values={{ planId: plan.id }} />
                  <p className="text-sm text-ink/70">{t("deleteHint")}</p>
                </ActionForm>
              </div>
            ) : (
              <div className={`${ui.warning} mt-3 space-y-2 text-sm`}>
                {usage.clients.length > 0 && (
                  <div>
                    <p className="font-semibold">{t("usedBy")}</p>
                    <ul className="mt-1 space-y-1">
                      {usage.clients.map((client) => (
                        <li key={client.id}>
                          <Link href={`/admin/clients/${client.id}`} className="font-semibold underline">
                            {client.name}
                          </Link>
                          {client.nextPlanName &&
                            ` · ${
                              client.switchAt
                                ? t("switching", {
                                    plan: pickLocalized(client.nextPlanName, locale),
                                    date: dateFormat.format(client.switchAt),
                                  })
                                : t("switchingNoDate", { plan: pickLocalized(client.nextPlanName, locale) })
                            }`}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {usage.incoming.length > 0 && (
                  <p>
                    <span className="font-semibold">{t("incoming")}</span>{" "}
                    {usage.incoming.map((client) => client.name).join(", ")}
                  </p>
                )}
                {usage.offers.length > 0 && (
                  <p>
                    <span className="font-semibold">{t("offers")}</span>{" "}
                    {usage.offers.map((offer) => pickLocalized(offer.title, locale)).join(", ")}
                  </p>
                )}
                <p>{t("usedHint")}</p>
              </div>
            ))(usages.get(plan.id))}
        {open && <PlanEditor plan={plan} plans={plans} noticeDays={Number(noticeDays)} />}
      </li>
    );
  };

  return (
    <main id="contenu" className="mx-auto max-w-4xl space-y-6 px-4 py-8 lg:mx-0 lg:px-8">
      <h1 className="text-3xl font-extrabold">{t("title")}</h1>
      <AdminSubNav group="plans" current="/admin/packs" />
      <p className="text-ink/80">{t("intro")}</p>
      <ul className="space-y-3">{onSale.map(row)}</ul>
      {/* Anciens packs : plus en vente, gardés pour les clients qui les ont encore. */}
      {old.length > 0 && (
        <details className="space-y-3" open={old.some((plan) => plan.code === editing)}>
          <summary className="hn-summary cursor-pointer py-2.5 text-lg font-bold text-night">
            {t("oldPlans", { count: old.length })}
          </summary>
          <p className="mb-3 text-sm text-ink/70">{t("oldPlansHint")}</p>
          <ul className="space-y-3">{old.map(row)}</ul>
        </details>
      )}
      {/* Lien partagé ou pack inconnu : rien à ouvrir. */}
      {editing && !plans.some((plan) => plan.code === editing) && <p className={ui.error}>{t("unknown")}</p>}
    </main>
  );
}

/** Formulaire complet d'un pack (affiché seulement pour le pack ouvert). */
async function PlanEditor({
  plan,
  plans,
  noticeDays,
}: {
  plan: Awaited<ReturnType<typeof listPlans>>[number];
  plans: Awaited<ReturnType<typeof listPlans>>;
  noticeDays: number;
}) {
  const [t, tCommon, tCategories] = await Promise.all([
    getTranslations("admin.plans"),
    getTranslations("common"),
    getTranslations("home.grid.categories"),
  ]);
  const locale = resolveLocale(await getLocale());
  const included = FEATURE_KEYS.filter((key) => Boolean(plan.features[key]));
  // Fonctions rangées par thème (ordre du comparatif du site commercial).
  const groups = GRID_CATEGORIES.map((category) => ({
    category,
    keys: FEATURE_KEYS.filter((key) => FEATURE_CATEGORY[key] === category),
  })).filter((group) => group.keys.length > 0);
  return (
    <ActionForm action={savePlanAction} submitLabel={tCommon("save")} className="mt-4 space-y-4">
      <Hidden values={{ planId: plan.id }} />
      <ToggleField name="isPublic" label={t("isPublic")} defaultChecked={plan.isPublic} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id={`name-${plan.id}`}
          name="name"
          label={t("name")}
          defaultValue={plan.name.fr}
          required
        />
        <TextField
          id={`price-${plan.id}`}
          name="price"
          inputMode="decimal"
          label={t("price")}
          hint={t("priceHint", { days: noticeDays })}
          defaultValue={centsToInput(plan.priceCents)}
          required
        />
      </div>
      <details className="group/opts rounded-xl bg-mist-50 px-4">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between font-medium text-night [&::-webkit-details-marker]:hidden">
          {tCommon("moreOptions")}
          <span aria-hidden="true" className="text-ink/50 transition group-open/opts:rotate-180">
            ▾
          </span>
        </summary>
        <div className="grid gap-4 pb-4 sm:grid-cols-2">
          <TextField
            id={`description-${plan.id}`}
            name="description"
            label={t("description")}
            hint={t("descriptionHint")}
            defaultValue={plan.description?.fr ?? ""}
          />
          <TextField
            id={`noCommitmentFee-${plan.id}`}
            name="noCommitmentFee"
            inputMode="decimal"
            label={t("noCommitmentFee")}
            hint={t("noCommitmentFeeHint")}
            defaultValue={plan.noCommitmentFeeCents === null ? "" : centsToInput(plan.noCommitmentFeeCents)}
          />
          {/* Pack « site seul » : le pack avec réservation qui le reprend entièrement. */}
          {!planAllowsBooking(plan.features) && plan.bookingTwinCode && (
            <SelectField
              id={`twin-${plan.id}`}
              name="bookingTwinCode"
              label={t("bookingTwin")}
              hint={t("bookingTwinHint")}
              defaultValue={plan.bookingTwinCode ?? ""}
              options={[
                { value: "", label: t("none") },
                ...plans
                  .filter((item) => planAllowsBooking(item.features))
                  .map((item) => ({ value: item.code, label: pickLocalized(item.name, locale) })),
              ]}
            />
          )}
        </div>
      </details>
      <details className="group rounded-[var(--radius-card)] border border-navy/10 p-4">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-semibold text-night [&::-webkit-details-marker]:hidden">
          {t("limits")}
          <span aria-hidden="true" className="text-ink/50 transition group-open:rotate-180">
            ▾
          </span>
        </summary>
        <p className="mt-2 text-sm text-ink/70">{t("limitsHint")}</p>
        <div className="mt-2">
          {LIMITS.map((key) => (
            <LimitField
              key={key}
              id={`${key}-${plan.id}`}
              name={key}
              label={t(key)}
              unlimitedLabel={t("unlimited")}
              defaultValue={plan.limits[key] ?? null}
            />
          ))}
          <LimitField
            id={`sms-${plan.id}`}
            name="smsPerMonth"
            label={t("smsPerMonth")}
            unlimitedLabel={t("unlimited")}
            defaultValue={plan.limits.smsPerMonth ?? 0}
            allowUnlimited={false}
          />
        </div>
      </details>
      <details className="group rounded-[var(--radius-card)] border border-navy/10 p-4">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-semibold text-night [&::-webkit-details-marker]:hidden">
          <span>
            {t("features")}
            <span className="block text-sm font-normal text-ink/70">
              {t("featuresCount", { count: included.length, total: FEATURE_KEYS.length })}
            </span>
          </span>
          <span aria-hidden="true" className="text-ink/50 transition group-open:rotate-180">
            ▾
          </span>
        </summary>
        <p className="mt-2 text-sm text-ink/70">{t("featuresHint")}</p>
        <div className="mt-3 space-y-5">
          {groups.map(({ category, keys }) => {
            const chips = (
              <ChipCheckboxes
                name="feature"
                legend={tCategories(category)}
                options={keys.map((key) => ({ value: key, label: t(`featureLabels.${key}`) }))}
                defaultValues={included}
              />
            );
            if (keys.length <= LONG_GROUP) return <div key={category}>{chips}</div>;
            // Thème long : replié, le titre et le compte restent visibles (pastilles toujours envoyées).
            return (
              <details key={category} className="group/theme">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
                  <span>
                    <span className="block font-medium text-night">{tCategories(category)}</span>
                    <span className="block text-sm text-ink/70">
                      {t("featuresCount", {
                        count: keys.filter((key) => included.includes(key)).length,
                        total: keys.length,
                      })}
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-ink/50 transition group-open/theme:rotate-180">
                    ▾
                  </span>
                </summary>
                <div className="mt-2 [&_legend]:sr-only">{chips}</div>
              </details>
            );
          })}
        </div>
      </details>
      <p className="text-sm text-ink/70">{plan.stripePriceId ? t("cardReady") : t("noStripe")}</p>
    </ActionForm>
  );
}
