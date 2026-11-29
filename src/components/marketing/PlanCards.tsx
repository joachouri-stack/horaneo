import { getTranslations } from "next-intl/server";
import { PLATFORM_CURRENCY } from "@/config/billing";
import { Link } from "@/i18n/navigation";
import { pickLocalized, type Locale, type LocalizedText } from "@/i18n/locales";
import { formatMoney, moneyParts } from "@/lib/format";
import type { PlanFeatures, PlanLimits } from "@/db/schema";
import { gridCard, type CardLine } from "@/modules/billing/grid";
import type { LaunchOfferView } from "@/modules/billing/launch-offers";
import {
  monthlyEquivalentCents,
  yearlyPriceCents,
  yearlySavingCents,
  type BillingInterval,
} from "@/modules/billing/yearly";
import { ttcHintCents } from "@/modules/billing/vat";
import { PlanSpotlight } from "./PlanSpotlight";
import { ArrowLine, CheckLine, CrownLine, DiamondLine, GiftLine, LeafLine, TabletLine } from "./line-icons";

type CardPlan = {
  id: string;
  code: string;
  name: LocalizedText;
  description: LocalizedText | null;
  priceCents: number;
  features: PlanFeatures;
  limits: PlanLimits;
};

const ICONS = [LeafLine, CrownLine, DiamondLine];
/** Lignes affichées d'emblée sur chaque carte ; les suivantes se déplient. */
const VISIBLE_LINES = 6;
/** Boutons des packs clairs : blanc, filet en dégradé violet → bleu du logo. */
const OUTLINE_BUTTON =
  "border-2 border-transparent text-night [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(110deg,#7b3fe4,#2563eb)_border-box] hover:shadow-[0_12px_28px_-14px_rgba(91,70,240,.6)]";
const ENTRY_BUTTON = OUTLINE_BUTTON;
const TOP_BUTTON = OUTLINE_BUTTON;
/** Bouton du pack mis en avant : dégradé du « S » (magenta → violet → bleu), avec reflet. */
const FEATURED_BUTTON =
  "hn-shine hn-brand-gradient text-white focus-visible:outline-white shadow-[0_14px_32px_-12px_rgba(165,47,216,.75)] hover:brightness-110";
/** Pictogramme des packs : carré arrondi au dégradé du logo. */
const ICON_BOX = "bg-[linear-gradient(135deg,var(--color-violet),var(--color-azure-dark))] text-white";

/**
 * Cartes des packs (Starter, Pro, Business) : nom, prix, description, ce que
 * le pack ajoute au précédent, ce qui n'est pas inclus, bouton et conditions.
 * Tout vient des réglages des packs (gridCard) ; le pack du milieu, le plus
 * populaire, est mis en valeur sur fond sombre ; le premier, porte d'entrée,
 * porte un filet d'accent et reste en tête sur téléphone ; le dernier, le plus
 * complet, est une carte nacrée à filet lavande. Une offre de lancement ouverte
 * (tablette) s'affiche sur son pack avec le nombre réel de places restantes.
 */
export async function PlanCards({
  plans,
  locale,
  soon,
  display,
  vatPercent = 0,
  commitmentMonths,
  noCommitment = true,
  offers,
  yearly,
  trialDays = 0,
}: {
  plans: CardPlan[];
  locale: Locale;
  soon: string[];
  display: string;
  /** Taux de TVA (réglage) : montant TTC en petit sous les prix affichés HT. */
  vatPercent?: number;
  commitmentMonths: number;
  /** Formule sans engagement proposée à côté de l'engagement (réglage admin). */
  noCommitment?: boolean;
  offers: LaunchOfferView[];
  /** Paiement à l'année proposé, et ses mois offerts (réglages). */
  yearly: { enabled: boolean; freeMonths: number };
  /** Essai gratuit à la première souscription (réglage admin ; 0 : pas d'essai). */
  trialDays?: number;
}) {
  const t = await getTranslations("home.plans");
  const tGrid = await getTranslations("home.grid");
  const soonSet = new Set(soon);
  const pair = plans.length <= 2;
  // Prix des packs comparés côte à côte : toujours avec centimes (« 552,00 € », « 92,00 € »).
  const money = (cents: number) => formatMoney(cents, PLATFORM_CURRENCY, locale, { cents: true });
  // Prix des cartes : partie entière en grand, centimes et devise en petit.
  const bigPrice = (cents: number, gold: boolean, className: string, tailClass = "") => {
    // Prix payants toujours avec centimes (« 46,00 € » à côté de « 19,99 € ») ; gratuit : « 0 € ».
    const { lead, tail } = moneyParts(cents, PLATFORM_CURRENCY, locale, { cents: cents > 0 });
    return (
      <span
        className={`font-display font-semibold leading-none tracking-[-0.035em] tabular-nums ${gold ? "hn-gold" : className}`}
      >
        <span className={`text-mk-price ${pair ? "max-sm:text-[2rem]" : ""}`}>{lead}</span>
        <span className={`text-[1.5rem] tracking-[-0.02em] ${pair ? "max-sm:text-[1rem]" : ""} ${tailClass}`}>
          {tail}
        </span>
      </span>
    );
  };
  const nameOf = (code: string | null) =>
    pickLocalized(plans.find((plan) => plan.code === code)?.name ?? null, locale);
  const text = (line: CardLine) => {
    const base = `rows.${line.key}` as "rows.photos";
    if (line.count === null && tGrid.has(`${base}.cardUnlimited` as "rows.photos.cardUnlimited"))
      return tGrid(`${base}.cardUnlimited` as "rows.photos.cardUnlimited");
    return tGrid(`${base}.card` as "rows.photos.card", { count: line.count ?? 0 });
  };

  // Packs côte à côte : en rangée à faire glisser sur téléphone (la carte suivante dépasse,
  // flèches et points au-dessus). Deux packs : côte à côte et centrés dès la tablette. Trois
  // packs ou plus : rangée à faire glisser aussi sur tablette, grille de trois sur ordinateur.
  // Deux packs : côte à côte sur tous les écrans ; sur téléphone, cartes compactes (classes « phone »).
  const phone = (classes: string) => (pair ? classes : "");
  return (
    <PlanSpotlight
      count={pair ? 1 : plans.length}
      labels={{ previous: t("carousel.previous"), next: t("carousel.next"), goTo: t("carousel.goTo") }}
      className={
        pair
          ? "-mx-1 grid grid-cols-2 items-stretch gap-2.5 pt-5 sm:mx-auto sm:max-w-[56rem] sm:gap-6 lg:gap-8"
          : "-mx-4 flex snap-x snap-mandatory scroll-px-4 items-stretch gap-4 overflow-x-auto overscroll-x-contain px-4 pb-10 pt-5 [scrollbar-width:none] sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:mx-0 lg:grid lg:snap-none lg:grid-cols-3 lg:gap-6 lg:overflow-visible lg:px-0 lg:pb-0 lg:pt-0"
      }
    >
      {plans.map((plan, index) => {
        // Pack mis en avant (« Le plus populaire ») : celui du milieu dans une grille de trois, sinon le dernier.
        const featured =
          plans.length >= 3
            ? index === Math.floor(plans.length / 2)
            : plans.length > 1 && index === plans.length - 1;
        // Premier pack : porte d'entrée, mise en valeur légère (filet d'accent, halo, étiquette).
        const entry = plans.length > 1 && index === 0;
        // Dernier pack d'une grille de trois : le plus complet, carte claire nacrée à filet lavande.
        const top = plans.length >= 3 && index === plans.length - 1;
        const Icon = ICONS[Math.min(index, ICONS.length - 1)];
        const name = pickLocalized(plan.name, locale);
        const card = gridCard(plan, plans, soonSet);
        const paid = plan.priceCents > 0;
        const offer = offers.find((item) => item.planCode === plan.code && item.open);
        // « Démarrer » mène à la commande (paiement Stripe) ; tant que la vente en ligne est
        // fermée (pages légales non publiées), la page de commande propose d'être rappelé.
        const withYearly = paid && yearly.enabled;
        const yearlyCents = yearlyPriceCents(plan.priceCents, yearly.freeMonths);
        // Montants TTC en petit sous les prix HT (rien si les prix sont affichés TTC ou sans TVA).
        const monthlyTtcCents = ttcHintCents(plan.priceCents, display, vatPercent);
        const yearlyTtcCents = ttcHintCents(yearlyCents, display, vatPercent);
        const hrefFor = (billing: BillingInterval) => ({
          pathname: "/commander" as const,
          query: billing === "year" ? { pack: plan.code, billing } : { pack: plan.code },
        });
        const check = (
          <span
            className={`mt-[1px] flex size-[18px] flex-none items-center justify-center rounded-full text-white ${phone("max-sm:size-[15px]")} ${
              featured ? "hn-brand-gradient" : ICON_BOX
            }`}
          >
            <CheckLine className="size-3" />
          </span>
        );
        const muted = featured ? "text-[#aab3c7]" : "text-ink-soft";
        const strong = featured ? "text-white" : "text-night";
        // Couleur des petits titres et liens de la carte.
        const tint = featured ? "text-champagne" : top ? "text-copper" : "text-accent-strong";

        const line = (item: CardLine, key: string) => (
          <li
            key={key}
            data-only={item.solution ?? undefined}
            className={`flex items-start gap-2.5 ${phone("max-sm:gap-1.5")}`}
          >
            {check}
            <span>
              {text(item)}
              {item.soon && (
                <span
                  className={`ml-1.5 inline-block rounded-full px-1.5 py-px align-[1px] text-[0.875rem] font-medium ${
                    featured ? "bg-white/10 text-champagne" : "bg-mist-50 text-ink-soft"
                  }`}
                >
                  {t("soonTag")}
                </span>
              )}
            </span>
          </li>
        );

        return (
          <article
            key={plan.id}
            data-plan={plan.code}
            data-reveal
            className={`hn-spot relative flex flex-col rounded-[1.4rem] p-6 transition ${pair ? "min-w-0 max-sm:rounded-2xl max-sm:px-3 max-sm:pb-4 max-sm:pt-6" : "w-[86%] flex-none snap-center sm:w-[46%] lg:w-auto"} duration-300 motion-reduce:transition-none lg:p-7 ${
              featured
                ? "bg-[radial-gradient(120%_60%_at_50%_-8%,#1d2366_0%,#0b1033_55%,#070b24_100%)] text-[#d5dbe8] shadow-[0_40px_80px_-36px_rgba(18,26,44,.85),0_0_0_1px_rgba(160,140,255,.08)] [--spot:rgba(160,140,255,.11)] lg:-my-3 lg:py-10"
                : entry
                  ? "bg-white shadow-[0_1px_2px_rgba(15,24,48,.04),0_30px_60px_-36px_rgba(91,70,240,.45)] [--spot:rgba(123,63,228,.08)] hover:-translate-y-1 hover:shadow-[0_36px_70px_-34px_rgba(91,70,240,.55)]"
                  : top
                    ? "bg-white shadow-[0_1px_2px_rgba(15,24,48,.04),0_30px_60px_-36px_rgba(91,70,200,.35)] [--spot:rgba(160,140,255,.16)] hover:-translate-y-1 hover:shadow-[0_36px_70px_-34px_rgba(91,70,200,.45)]"
                    : "border border-hairline bg-white/90 shadow-[0_1px_2px_rgba(15,24,48,.04),0_12px_32px_-24px_rgba(15,24,48,.18)] backdrop-blur-sm [--spot:color-mix(in_srgb,var(--color-accent)_9%,transparent)] hover:-translate-y-1 hover:shadow-[0_28px_50px_-30px_rgba(15,24,48,.35)]"
            }`}
          >
            {entry && (
              <>
                {/* Filet complet et halo de l'accent de la solution. */}
                <span aria-hidden="true" className="hn-edge hn-edge-full" />
                <p
                  className={`absolute right-5 top-0 -translate-y-1/2 whitespace-nowrap rounded-full bg-[linear-gradient(110deg,var(--color-violet),var(--color-azure-dark))] px-3 py-1 text-[0.875rem] font-medium tracking-[0.02em] text-white shadow-[0_6px_16px_-8px_rgba(91,70,240,.8)] ${phone("max-sm:left-1/2 max-sm:right-auto max-sm:-translate-x-1/2 max-sm:px-2.5 max-sm:text-[0.6875rem]")}`}
                >
                  {t("entryTag")}
                </p>
              </>
            )}
            {top && (
              <>
                {/* Filet lavande, reflet nacré en haut de la carte. */}
                <span aria-hidden="true" className="hn-edge hn-edge-gold" />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-36 rounded-t-[1.4rem] bg-gradient-to-b from-champagne-soft to-transparent"
                />
                <p className="absolute right-5 top-0 -translate-y-1/2 rounded-full bg-deep px-3 py-1 text-[0.875rem] font-medium tracking-[0.02em] text-champagne shadow-[0_6px_16px_-8px_rgba(18,26,44,.6)]">
                  {t("completeTag")}
                </p>
              </>
            )}
            {featured && (
              <>
                {/* Liseré lavande qui tourne lentement, grain léger, reflet en haut de la carte. */}
                <span aria-hidden="true" className="hn-ring" />
                <span
                  aria-hidden="true"
                  className="hn-grain pointer-events-none absolute inset-0 rounded-[1.4rem]"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-40 rounded-t-[1.4rem] bg-gradient-to-b from-champagne/10 to-transparent"
                />
                <p
                  className={`hn-brand-gradient absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-4 py-1.5 text-[0.9375rem] font-semibold tracking-[0.01em] text-white shadow-[0_10px_24px_-10px_rgba(165,47,216,.8)] ${phone("max-sm:px-2.5 max-sm:py-1 max-sm:text-[0.6875rem]")}`}
                >
                  <span aria-hidden="true" className={`mr-1.5 ${phone("max-sm:mr-1")}`}>
                    ★
                  </span>
                  {t("recommended")}
                </p>
              </>
            )}
            <div className={`relative flex items-center gap-3 ${phone("max-sm:block")}`}>
              <span
                className={`flex size-12 flex-none items-center justify-center rounded-[0.9rem] ${ICON_BOX} ${phone("max-sm:hidden")} ${
                  featured
                    ? "shadow-[0_10px_24px_-10px_rgba(123,63,228,.9)] ring-1 ring-white/20"
                    : "shadow-[0_10px_22px_-10px_rgba(91,70,240,.7)]"
                }`}
              >
                <Icon className="size-6" />
              </span>
              <div>
                <h3
                  className={`font-display text-mk-card font-semibold tracking-[-0.015em] ${strong} ${phone("max-sm:text-[1.0625rem]")}`}
                >
                  {name}
                </h3>
                {plan.description && (
                  <p className={`text-[0.9375rem] leading-snug ${muted} ${phone("max-sm:text-[0.75rem]")}`}>
                    {pickLocalized(plan.description, locale)}
                  </p>
                )}
              </div>
            </div>

            <div className={`relative mt-6 ${withYearly ? "lg:min-h-[4.6rem]" : ""} ${phone("max-sm:mt-3")}`}>
              <p
                data-billing-only={withYearly ? "month" : undefined}
                className={`flex items-baseline gap-2 ${phone("max-sm:flex-wrap max-sm:gap-x-1 max-sm:gap-y-0")}`}
              >
                {bigPrice(plan.priceCents, featured, strong, "")}
                <span className={`text-[1.0625rem] ${muted} ${phone("max-sm:text-[0.75rem]")}`}>
                  {paid ? t("perMonth", { display }) : t("freeSuffix")}
                </span>
              </p>
              {monthlyTtcCents !== null && (
                <p
                  data-billing-only={withYearly ? "month" : undefined}
                  className={`mt-1.5 text-[0.9375rem] ${muted} ${phone("max-sm:text-[0.75rem]")}`}
                >
                  {t("ttcMonthly", { amount: money(monthlyTtcCents) })}
                </p>
              )}
              {withYearly && (
                <div data-billing-only="year">
                  <p className={`flex items-baseline gap-2 ${phone("max-sm:flex-wrap max-sm:gap-x-1")}`}>
                    {bigPrice(yearlyCents, featured, strong, "")}
                    <span className={`text-[1.0625rem] ${muted} ${phone("max-sm:text-[0.75rem]")}`}>
                      {t("perYear", { display })}
                    </span>
                  </p>
                  {yearlyTtcCents !== null && (
                    <p className={`mt-1.5 text-[0.9375rem] ${muted} ${phone("max-sm:text-[0.75rem]")}`}>
                      {t("ttcYearly", { amount: money(yearlyTtcCents) })}
                    </p>
                  )}
                  <p className={`mt-1.5 text-[0.9375rem] ${muted} ${phone("max-sm:text-[0.75rem]")}`}>
                    {t("yearlyDetail", {
                      monthly: money(monthlyEquivalentCents(yearlyCents)),
                      display,
                      months: yearly.freeMonths,
                    })}
                    {yearly.freeMonths > 0 && (
                      <span
                        className={`ml-2 inline-block rounded-full px-2 py-px text-[0.875rem] font-medium ${
                          featured
                            ? "bg-champagne/15 text-champagne"
                            : top
                              ? "bg-champagne-soft text-copper"
                              : "bg-accent-soft text-accent-strong"
                        }`}
                      >
                        {t("yearlySaving", {
                          amount: money(yearlySavingCents(plan.priceCents, yearly.freeMonths)),
                        })}
                      </span>
                    )}
                  </p>
                </div>
              )}
            </div>

            {/* Essai gratuit (réglage) : pastille sous le prix, comme la maquette. */}
            {paid && trialDays > 0 && (
              <div
                className={`relative mt-4 flex items-center gap-3 rounded-2xl px-4 py-2.5 ${phone("max-sm:mt-3 max-sm:gap-1.5 max-sm:rounded-xl max-sm:px-2 max-sm:py-1.5")} ${
                  featured ? "bg-white/10 ring-1 ring-white/15" : "bg-[#f1edff] ring-1 ring-[#e2dafd]"
                }`}
              >
                <GiftLine
                  className={`size-6 flex-none ${featured ? "text-white" : "text-violet"} ${phone("max-sm:size-4")}`}
                />
                <span className="leading-tight">
                  <span
                    className={`block text-[1rem] font-semibold ${strong} ${phone("max-sm:text-[0.75rem]")}`}
                  >
                    {t("trial", { days: trialDays })}
                  </span>
                  <span className={`block text-[0.8125rem] ${muted} ${phone("max-sm:hidden")}`}>
                    {t("trialNote")}
                  </span>
                </span>
              </div>
            )}

            <ul
              className={`relative mt-6 flex flex-col gap-2.5 border-t pt-5 text-[1.0625rem] leading-snug ${phone("max-sm:mt-4 max-sm:gap-2 max-sm:pt-3.5 max-sm:text-[0.8125rem]")} ${featured ? "border-white/10" : top ? "border-champagne/30" : "border-hairline"}`}
            >
              {card.previous && (
                <li className={`flex items-start gap-2.5 font-medium ${strong} ${phone("max-sm:gap-1.5")}`}>
                  {check}
                  {t("everythingIn", { plan: nameOf(card.previous) })}
                </li>
              )}
              {card.included.slice(0, VISIBLE_LINES).map((item, i) => line(item, `i${i}`))}
            </ul>
            {/* Listes longues : le reste se déplie, pour garder des cartes lisibles d'un coup d'œil. */}
            {card.included.length > VISIBLE_LINES && (
              <details
                className={`group/more relative mt-2.5 text-[1.0625rem] leading-snug ${phone("max-sm:text-[0.8125rem]")}`}
              >
                <summary
                  className={`inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-[0.9375rem] font-medium ${phone("max-sm:text-[0.75rem]")} underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden ${tint}`}
                >
                  <span className="group-open/more:hidden">{t("showAll")}</span>
                  <span className="hidden group-open/more:inline">{t("showLess")}</span>
                  <ArrowLine className="size-3.5 rotate-90 transition-transform group-open/more:-rotate-90" />
                </summary>
                <ul className="flex flex-col gap-2.5 pt-1">
                  {card.included.slice(VISIBLE_LINES).map((item, i) => line(item, `r${i}`))}
                </ul>
              </details>
            )}

            {/* Ce que le pack n'a pas : une seule ligne qui renvoie au pack suivant (plutôt qu'une liste en négatif). */}
            {card.missing.length > 0 && plans[index + 1] && (
              <p
                className={`relative mt-5 text-[0.9375rem] leading-snug ${muted} ${phone("max-sm:mt-3 max-sm:text-[0.75rem]")}`}
              >
                {t("withNextPlan", {
                  plan: pickLocalized(plans[index + 1].name, locale),
                  items: new Intl.ListFormat(locale, { type: "conjunction" }).format(
                    card.missing.map((item, i) => {
                      // Intitulé court de la carte (sans quantité), sinon celui du comparatif.
                      const base = `rows.${item.key}`;
                      const short = [`${base}.cardUnlimited`, `${base}.card`].find(
                        (key) =>
                          tGrid.has(key as "rows.photos.label") &&
                          !String(tGrid.raw(key as "rows.photos.label")).includes("{"),
                      );
                      const text = tGrid((short ?? `${base}.label`) as "rows.photos.label");
                      return i === 0 ? text : text.charAt(0).toLowerCase() + text.slice(1);
                    }),
                  ),
                })}
              </p>
            )}

            {/* Offre réservée au paiement à l'année : en mensuel, une ligne le dit au lieu de la promettre. */}
            {offer && offer.requiresCommitment && withYearly && (
              <p
                data-billing-only="month"
                className={`relative mt-6 flex items-center gap-2 text-[0.9375rem] leading-snug ${muted}`}
              >
                <TabletLine className="size-5 flex-none" />
                {t("tablet.yearlyOnly", { title: pickLocalized(offer.title, locale) })}
              </p>
            )}
            {offer && (
              <div
                data-billing-only={offer.requiresCommitment && withYearly ? "year" : undefined}
                className={`relative mt-6 flex items-center gap-3 rounded-xl border p-3.5 ${featured ? "border-champagne/30 bg-white/[0.04]" : top ? "border-champagne/40 bg-champagne-soft/60" : "border-accent-line bg-accent-soft/60"}`}
              >
                <span
                  className={`flex size-11 flex-none items-center justify-center rounded-lg ${featured ? "bg-champagne/15 text-champagne" : top ? "bg-white text-copper" : "bg-white text-accent"}`}
                >
                  <TabletLine className="size-6" />
                </span>
                <div className="min-w-0 text-[0.9375rem] leading-snug">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className={`font-medium ${strong}`}>{pickLocalized(offer.title, locale)}</span>
                    <span
                      className={`rounded-full px-2 py-px text-[0.875rem] ${featured ? "bg-champagne/15 text-champagne" : top ? "bg-white text-copper" : "bg-white text-accent-strong"}`}
                    >
                      {t("tablet.badge")}
                    </span>
                  </p>
                </div>
              </div>
            )}

            <div className={`relative mt-auto pt-6 ${phone("max-sm:pt-4")}`}>
              <Link
                data-billing-only={withYearly ? "month" : undefined}
                href={hrefFor("month")}
                aria-label={t("choose", { plan: name })}
                className={`group flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-[1.0625rem] font-medium transition duration-200 motion-reduce:transition-none ${phone("max-sm:min-h-11 max-sm:gap-1 max-sm:px-2 max-sm:text-[0.875rem]")} ${
                  featured
                    ? FEATURED_BUTTON
                    : top && paid
                      ? TOP_BUTTON
                      : entry && paid
                        ? ENTRY_BUTTON
                        : paid
                          ? OUTLINE_BUTTON
                          : "border border-hairline bg-white text-night hover:border-accent-line hover:text-accent-strong"
                }`}
              >
                {t("start")}
                <ArrowLine className="size-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
              {withYearly && (
                <Link
                  data-billing-only="year"
                  href={hrefFor("year")}
                  aria-label={t("choose", { plan: name })}
                  className={`group flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-[1.0625rem] font-medium transition duration-200 motion-reduce:transition-none ${phone("max-sm:min-h-11 max-sm:gap-1 max-sm:px-2 max-sm:text-[0.875rem]")} ${
                    featured
                      ? FEATURED_BUTTON
                      : top && paid
                        ? TOP_BUTTON
                        : entry && paid
                          ? ENTRY_BUTTON
                          : paid
                            ? OUTLINE_BUTTON
                            : "border border-hairline bg-white text-night hover:border-accent-line hover:text-accent-strong"
                  }`}
                >
                  {t("start")}
                  <ArrowLine className="size-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
              )}
              <p
                data-billing-only={withYearly ? "month" : undefined}
                className={`mt-3 text-center text-[0.875rem] leading-snug ${muted} ${phone("max-sm:mt-2 max-sm:text-[0.6875rem]")}`}
              >
                {paid
                  ? t("contractPaid", {
                      months: commitmentMonths,
                      display,
                      choice: noCommitment ? "yes" : "no",
                    })
                  : t("contractFree")}
              </p>
              {withYearly && (
                <p
                  data-billing-only="year"
                  className={`mt-3 text-center text-[0.875rem] leading-snug ${muted} ${phone("max-sm:mt-2 max-sm:text-[0.6875rem]")}`}
                >
                  {t("contractYearly", { display })}
                </p>
              )}
              {offer && (
                <details
                  data-billing-only={offer.requiresCommitment && withYearly ? "year" : undefined}
                  className={`group mt-2 text-center text-[0.875rem] leading-snug ${muted}`}
                >
                  <summary
                    className={`inline-flex min-h-11 cursor-pointer list-none items-center underline underline-offset-2 [&::-webkit-details-marker]:hidden ${featured ? "hover:text-champagne" : "hover:text-accent-strong"}`}
                  >
                    {t("tablet.conditions")}
                  </summary>
                  <p className="mt-1 text-left">{pickLocalized(offer.conditions, locale)}</p>
                </details>
              )}
            </div>
          </article>
        );
      })}
    </PlanSpotlight>
  );
}
