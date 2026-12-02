import type { Metadata } from "next";
import { PLATFORM_CURRENCY } from "@/config/billing";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { TextField } from "@/components/admin/fields";
import { EmailSuggestion } from "@/components/auth/EmailSuggestion";
import { OrderChoices } from "@/components/marketing/OrderChoices";
import { PlatformHeader } from "@/components/layout/PlatformHeader";
import { ui } from "@/components/ui/styles";
import { withPlatform } from "@/db/access";
import { pickLocalized } from "@/i18n/locales";
import { Link, redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/translator";
import { getCurrentSession, getManagedTenants } from "@/lib/auth/session";
import { listLaunchOffers } from "@/modules/billing/launch-offers";
import { findOpenTrialOffer, trialDaysFor } from "@/modules/billing/trial-offers";
import { parseInterval } from "@/modules/billing/yearly";
import { listPlanOptions, pricedOption } from "@/modules/billing/options";
import { listPublicPlans } from "@/modules/billing/plans";
import { formatMoney } from "@/lib/format";
import { salesOpen } from "@/modules/legal/documents";
import { getPlatformSetting } from "@/modules/settings";
import { submitOrderAction } from "./actions";

export async function generateMetadata({ params }: PageProps<"/[locale]/commander">): Promise<Metadata> {
  const t = await getTranslations({ locale: resolveLocale((await params).locale), namespace: "order" });
  return { title: t("metaTitle"), robots: { index: false } };
}

/**
 * Commande : le pack choisi sur l'accueil, puis un court formulaire.
 * Sans compte, pas d'inscription préalable : e-mail, prénom et nom se saisissent dans le formulaire.
 */
export default async function OrderPage({ params, searchParams }: PageProps<"/[locale]/commander">) {
  const locale = resolveLocale((await params).locale);
  setRequestLocale(locale);
  const query = await searchParams;
  const pack = typeof query.pack === "string" ? query.pack : "";
  // Pages légales pas encore publiées : les packs payants passent par « Être rappelé ».
  const { open, free } = await withPlatform(async (tx) => ({
    open: await salesOpen(tx),
    free: (await listPublicPlans(tx)).filter((plan) => plan.priceCents <= 0).map((plan) => plan.code),
  }));
  if (!open && !free.includes(pack)) {
    // Le choix mensuel ou annuel suit la demande de rappel.
    const billing = query.billing === "year" ? { billing: "year" } : {};
    redirect({ href: { pathname: "/rappel", query: pack ? { pack, ...billing } : billing }, locale });
  }
  // Pas de compte à créer avant : sans connexion, l'e-mail, le prénom et le nom se saisissent ici.
  const session = await getCurrentSession();
  // Déjà cliente : le changement de pack se fait depuis son espace.
  // Déjà gérante d'un site : le changement de pack se fait depuis son espace (un collaborateur peut commander).
  if (session && (await getManagedTenants(session.user.id)).some((tenant) => tenant.role === "owner"))
    redirect({ href: "/espace", locale });
  const [t, tHome] = await Promise.all([getTranslations("order"), getTranslations("home.plans")]);
  // Essai offert à cette cliente : lien reçu (?essai=…) ou adresse de la personne connectée.
  const offerId = typeof query.essai === "string" ? query.essai : null;
  const {
    plans,
    options,
    display,
    commitment,
    noCommitment,
    offers,
    yearly,
    vatPercent,
    trialDays: usualTrialDays,
    trialOffer,
  } = await withPlatform(async (tx) => ({
    trialOffer: await findOpenTrialOffer(tx, { offerId, email: session?.user.email }),
    offers: await listLaunchOffers(tx, { openOnly: true }),
    plans: await listPublicPlans(tx),
    options: await listPlanOptions(tx),
    display: String(await getPlatformSetting(tx, "prices_display")),
    commitment: Number(await getPlatformSetting(tx, "commitment_months")),
    noCommitment: Boolean(await getPlatformSetting(tx, "offer_no_commitment")),
    vatPercent: Number(await getPlatformSetting(tx, "vat_rate_percent")),
    trialDays: Number(await getPlatformSetting(tx, "trial_days")),
    yearly: {
      enabled: Boolean(await getPlatformSetting(tx, "yearly_billing_enabled")),
      freeMonths: Number(await getPlatformSetting(tx, "yearly_free_months")),
    },
  }));
  // Options choisies sur l'accueil (?options=booking,online-payment), reprises dans le formulaire.
  const initialOptions = typeof query.options === "string" ? query.options.split(",").slice(0, 20) : [];
  // Vente fermée : seuls les packs gratuits (s'il y en a) se commandent en ligne.
  const orderable = open ? plans : plans.filter((plan) => plan.priceCents <= 0);
  const selected =
    orderable.find((plan) => plan.code === pack) ??
    orderable.find((plan) => plan.priceCents > 0) ??
    orderable[0];
  const money = (cents: number) => formatMoney(cents, PLATFORM_CURRENCY, locale);

  // Vente fermée et aucun pack gratuit : on propose d'être rappelée.
  if (orderable.length === 0) {
    const tErrors = await getTranslations("errors");
    return (
      <>
        <PlatformHeader />
        <main id="contenu" className="text-mk-body mx-auto max-w-2xl space-y-6 px-4 py-8">
          <h1 className="font-display text-mk-h2 font-semibold tracking-[-0.025em]">{t("title")}</h1>
          <div className={`${ui.card} space-y-4`}>
            <p>{tErrors("sales_paused")}</p>
            <Link href="/rappel" className={`${ui.primaryButton} sm:w-auto`}>
              {tHome("callback")}
            </Link>
          </div>
        </main>
      </>
    );
  }

  // Offres de lancement (places réelles) : celles qui exigent un engagement se prennent à l'année.
  const offerNotes = offers.flatMap((offer) => {
    const plan = plans.find((item) => item.code === offer.planCode);
    if (!plan) return [];
    const yearlyOnly = offer.requiresCommitment && commitment === 0;
    // Engagement mensuel encore proposé : l'offre s'affiche avec la formule (plus bas).
    if (offer.requiresCommitment && !yearlyOnly && noCommitment) return [];
    if (yearlyOnly && !yearly.enabled) return [];
    return [
      {
        id: offer.id,
        yearlyOnly,
        planCode: offer.planCode,
        monthlyText: t("launchOfferMonthly", {
          offer: pickLocalized(offer.title, locale),
          remaining: offer.remaining,
        }),
        text: t("launchOffer", {
          offer: pickLocalized(offer.title, locale),
          plan: pickLocalized(plan.name, locale),
          remaining: offer.remaining,
          commitment: yearlyOnly ? "yes" : "no",
        }),
      },
    ];
  });
  // Même règle qu'à la création de la page de paiement : l'essai offert s'il est plus long.
  const offeredDays = trialOffer ? trialDaysFor(trialOffer.months, new Date()) : 0;
  const trialDays = Math.max(usualTrialDays, offeredDays);
  const offeredMonths = trialOffer && offeredDays >= usualTrialDays ? trialOffer.months : null;
  const paidOnly = orderable.every((plan) => plan.priceCents > 0);
  // Fin de l'essai gratuit (premier prélèvement), à partir d'aujourd'hui.
  const trialEnd = new Date();
  trialEnd.setDate(trialEnd.getDate() + trialDays);

  return (
    <>
      {/* Page de paiement épurée : pas de menu, seulement le retour aux packs. */}
      <PlatformHeader>
        <Link
          href={{ pathname: "/", hash: "tarifs" }}
          className="inline-flex min-h-11 items-center hover:text-white"
        >
          {t("compare")}
        </Link>
        {/* Déjà un compte : connexion, puis retour ici avec le même pack et la même formule. */}
        {!session && (
          <Link
            href={{
              pathname: "/connexion",
              query: {
                compte: "oui",
                suite: `/commander?pack=${encodeURIComponent(pack)}${query.billing === "year" ? "&billing=year" : ""}${offerId ? `&essai=${encodeURIComponent(offerId)}` : ""}`,
              },
            }}
            className="inline-flex min-h-11 items-center font-semibold hover:text-white"
          >
            {t("login")}
          </Link>
        )}
      </PlatformHeader>
      <main id="contenu" className="text-mk-body mx-auto max-w-2xl space-y-6 px-4 py-8">
        <div>
          <h1 className="font-display text-mk-h2 font-semibold tracking-[-0.025em]">{t("title")}</h1>
          <p className="mt-2 text-ink/80">{t("intro")}</p>
        </div>
        <div className={ui.card}>
          <ActionForm
            action={submitOrderAction}
            noValidate
            submitLabel={paidOnly ? t("submitPaid") : t("submit")}
            className="space-y-5"
          >
            <OrderChoices
              plans={orderable.map((plan) => ({
                code: plan.code,
                name: pickLocalized(plan.name, locale),
                priceCents: plan.priceCents,
                // Frais de création propres au pack, payés seulement sans engagement (si cette formule est proposée).
                note:
                  noCommitment && (plan.noCommitmentFeeCents ?? 0) > 0
                    ? t("creationFee", {
                        fee: money(plan.noCommitmentFeeCents!),
                        withCommitment: commitment > 0 ? "yes" : "no",
                      })
                    : null,
              }))}
              options={options.map((option) => ({
                ...pricedOption(option),
                name: pickLocalized(option.name, locale),
                description: pickLocalized(option.description, locale),
                icon: option.icon,
                available: option.isAvailable,
              }))}
              initialPlan={selected?.code ?? ""}
              initialOptions={initialOptions}
              initialBilling={parseInterval(query.billing)}
              yearly={yearly}
              display={display}
              vatPercent={vatPercent}
              trialDays={trialDays}
              offeredMonths={offeredMonths}
              // Fin de l'essai : date du premier prélèvement, annoncée avec son montant.
              firstCharge={new Intl.DateTimeFormat(locale, {
                day: "numeric",
                month: "long",
                year: "numeric",
              }).format(trialEnd)}
              offers={offerNotes}
              labels={{
                plan: t("plan"),
                options: t("options"),
                optionsHint: t("optionsHint"),
                total: t("total"),
                perMonth: tHome("perMonth", { display }),
                perYear: tHome("perYear", { display }),
                billing: t("billing"),
                monthly: t("billingMonthly"),
                monthlyHint: t("billingMonthlyHint"),
                yearly: t("billingYearly", { months: yearly.freeMonths }),
                // La mention des options n'apparaît que si des options se commandent ici.
                yearlyHint: t("billingYearlyHint", {
                  options: options.map(pricedOption).some((o) => o.orderable && o.priceCents !== null)
                    ? "yes"
                    : "no",
                }),
              }}
            />
            {/* Formule des packs payants : avec engagement (création offerte) ou sans (frais de création). */}
            {commitment > 0 && noCommitment && orderable.some((plan) => plan.priceCents > 0) && (
              // À l'année, les 12 mois sont payés d'avance : la formule ne concerne que le mensuel.
              <fieldset data-monthly-only>
                <legend className={ui.label}>{t("formula")}</legend>
                <p className="mb-2 text-sm text-ink/70">{t("formulaHint")}</p>
                {/* Offre de lancement (tablette) : réservée à la formule avec engagement, places réelles. */}
                {offers.map((offer) => {
                  const plan = plans.find((item) => item.code === offer.planCode);
                  return plan ? (
                    <p
                      key={offer.id}
                      className="mb-2 rounded-[var(--radius-card)] bg-navy/5 p-3 text-sm text-night"
                    >
                      {t("launchOffer", {
                        offer: pickLocalized(offer.title, locale),
                        plan: pickLocalized(plan.name, locale),
                        remaining: offer.remaining,
                        commitment: offer.requiresCommitment ? "yes" : "no",
                      })}
                    </p>
                  ) : null;
                })}
                <div className="space-y-2">
                  {[
                    {
                      value: "yes",
                      title: t("withCommitment", { months: commitment }),
                      // Essai gratuit : rien n'est prélevé à la commande.
                      text: trialDays > 0 ? t("withCommitmentTrial") : t("withCommitmentFree"),
                    },
                    {
                      value: "no",
                      title: t("withoutCommitment"),
                      text: orderable.some((plan) => (plan.noCommitmentFeeCents ?? 0) > 0)
                        ? t("withoutCommitmentPlanFee")
                        : t("withoutCommitmentFree"),
                    },
                  ].map((option) => (
                    <label
                      key={option.value}
                      className="flex cursor-pointer items-start gap-3 rounded-[var(--radius-card)] border-2 border-navy/15 p-4 has-[:checked]:border-navy"
                    >
                      <input
                        type="radio"
                        name="commitment"
                        value={option.value}
                        defaultChecked={option.value === "yes"}
                        className="mt-0.5 h-5 w-5 shrink-0 accent-navy"
                      />
                      <span>
                        <span className="block font-bold text-night">{option.title}</span>
                        <span className="block text-sm text-ink/70">{option.text}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {/* Coordonnées : saisies ici sans compte ; une personne connectée commande avec le sien. */}
            {session ? (
              <p className="text-sm text-ink/70">{t("orderingAs", { email: session.user.email })}</p>
            ) : (
              <>
                <div className="grid gap-5 sm:grid-cols-2">
                  <TextField name="firstName" autoComplete="given-name" label={t("firstName")} required />
                  <TextField name="lastName" autoComplete="family-name" label={t("lastName")} required />
                </div>
                <EmailSuggestion>
                  <TextField
                    name="email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    label={t("email")}
                    hint={offeredMonths ? t("emailOfferHint") : t("emailHint")}
                    // Lien d'essai offert : son adresse est déjà remplie (l'offre y est liée).
                    defaultValue={trialOffer?.email}
                    required
                  />
                </EmailSuggestion>
              </>
            )}
            <TextField name="businessName" autoComplete="organization" label={t("businessName")} required />
            <TextField name="activity" label={t("activity")} hint={t("activityHint")} required />
            <TextField
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              label={t("phone")}
              required
            />
            <TextField
              name="currentWebsite"
              inputMode="url"
              label={t("currentWebsite")}
              placeholder={t("currentWebsitePlaceholder")}
            />
            {/* Rappel avant le paiement : la formule ne concerne que les packs payants. */}
            <p className="text-sm text-ink/70">
              {noCommitment || commitment === 0
                ? [t("paidHint"), orderable.some((plan) => plan.priceCents <= 0) && t("freeHint")]
                    .filter(Boolean)
                    .join(" ")
                : t(trialDays > 0 ? "commitmentHintTrial" : "commitmentHint", { months: commitment })}
            </p>
            {/* Ce qui rassure juste avant de payer. */}
            <ul aria-label={t("reassurance.label")} className="grid gap-2 text-sm text-night sm:grid-cols-3">
              {(commitment === 0
                ? (["monthly", "yearly", "support", "secure"] as const)
                : (["support", "secure"] as const)
              ).map((key) => (
                // « Mensuel sans engagement » ou « Annuel » : selon le paiement choisi plus haut.
                <li
                  key={key}
                  data-monthly-only={key === "monthly" || undefined}
                  data-yearly-only={key === "yearly" || undefined}
                  className="flex items-center gap-2"
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 shrink-0 fill-success">
                    <path d="M8.1 14.3 3.8 10l1.4-1.4 2.9 2.9 6.7-6.7 1.4 1.4z" />
                  </svg>
                  {t(`reassurance.${key}`, { months: yearly.freeMonths })}
                </li>
              ))}
            </ul>
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                name="acceptTerms"
                required
                data-error-label={t("termsField")}
                className="mt-0.5 h-5 w-5 shrink-0 accent-navy"
              />
              <span>
                {t.rich("terms", {
                  link: (chunks) => (
                    <Link href="/conditions" target="_blank" className="font-semibold underline">
                      {chunks}
                    </Link>
                  ),
                })}
              </span>
            </label>
          </ActionForm>
        </div>
      </main>
    </>
  );
}
