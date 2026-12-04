import { getTranslations } from "next-intl/server";
import { LiveSearch } from "@/components/manager/LiveSearch";
import { DASH_ICONS, DashIcon, panel } from "@/components/manager/DashboardWidgets";
import { initials } from "@/components/manager/DayTimeline";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { canAccess } from "@/modules/team/access";
import { managerPage } from "@/lib/manager/page";
import {
  CUSTOMER_SEGMENT_KEYS,
  CUSTOMER_SORT_KEYS,
  customerDirectory,
  type CustomerSegment,
  type CustomerSort,
} from "@/modules/customers/customers";
import { formatPhone } from "@/modules/phone";
import { CUSTOMER_SEGMENTS, NO_SHOW_ALERT } from "@/config/customers";
import { siteBookingUrl } from "@/modules/site/booking-url";
import { CustomerListControls } from "@/components/manager/CustomerListControls";
import { CUSTOMER_SELECTION_FORM, CustomerSelectBar } from "@/components/manager/CustomerSelectBar";
import { CAMPAIGN_AUDIENCE } from "@/config/campaigns";

/** Fiches affichées d'abord, puis ajoutées à chaque « Afficher plus » (plafond pour le téléphone). */
const PAGE_SIZE = 200;
const MAX_SHOWN = 1000;

/**
 * Étiquettes sobres : une seule couleur d'accent, réservée aux clients fidèles ; un client bloqué
 * reste en rouge (à voir tout de suite). Les autres en gris discret.
 */
const BADGES = {
  loyal: "bg-accent-soft text-accent-strong",
  new: "bg-mist-50 text-ink-soft ring-1 ring-inset ring-hairline",
  inactive: "bg-mist-50 text-ink-soft ring-1 ring-inset ring-hairline",
  absent: "bg-[#fdf3e2] text-[#8a5212]",
  blocked: "bg-danger-soft text-danger-ink",
} as const;

/** Action secondaire de l'en-tête (e-mail groupé, importer). */
const SECONDARY_ACTION =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-hairline bg-white px-4 text-center text-[0.9375rem] font-medium leading-tight text-night transition hover:border-accent-line";

/** Fichier clientes : chiffres clés, filtres par groupe, recherche et liste détaillée. */
export default async function CustomersPage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/clientes">) {
  const page = await managerPage(params, "customers");
  const query = await searchParams;
  const q = typeof query.q === "string" ? query.q : "";
  const segment: CustomerSegment = CUSTOMER_SEGMENT_KEYS.includes(query.groupe as CustomerSegment)
    ? (query.groupe as CustomerSegment)
    : "all";
  const sort: CustomerSort = CUSTOMER_SORT_KEYS.includes(query.tri as CustomerSort)
    ? (query.tri as CustomerSort)
    : "name";
  const t = await getTranslations("manager.customers");
  // E-mail groupé : cases à cocher, pour qui gère les campagnes (comprises dans le pack).
  const canEmail = Boolean(page.tenant.features.emailCampaigns) && canAccess(page.space, "marketing");
  const selecting = canEmail && query.choix === "1";
  // « Pas revenus depuis 2 mois » : le délai réglé, en mois.
  const inactiveMonths = Math.max(1, Math.round(CUSTOMER_SEGMENTS.inactiveDays / 30));
  const tCommon = await getTranslations("common");
  const now = new Date();
  // Liste affichée par tranches : « Afficher plus » ajoute la tranche suivante.
  const shown = Math.min(Math.max(Number(query.n) || PAGE_SIZE, PAGE_SIZE), MAX_SHOWN);
  const {
    customers: list,
    counts,
    matching,
  } = await page.db((tx) =>
    customerDirectory(tx, page.tenantId, { query: q, segment, sort, now, limit: shown }),
  );
  // « Pas revenus » : relance en un toucher (SMS ou e-mail préremplis, envoyés par la gérante).
  const bookingUrl =
    segment === "inactive" && page.tenant.status === "active"
      ? await page.db((tx) => siteBookingUrl(tx, page.tenantId))
      : null;
  const winback = (firstName: string) => {
    const values = { name: firstName, business: page.business.name, link: bookingUrl ?? "" };
    return {
      sms: t(bookingUrl ? "winback.sms" : "winback.smsNoLink", values),
      subject: t("winback.subject", values),
      body: t(bookingUrl ? "winback.body" : "winback.bodyNoLink", values),
    };
  };

  /** Lien de la liste : groupe, recherche et tri gardés sauf ceux changés. */
  const listHref = (changes: {
    groupe?: CustomerSegment;
    q?: string;
    tri?: CustomerSort;
    n?: number;
    choix?: boolean;
  }) => {
    const next = { groupe: segment, q, tri: sort, choix: selecting, ...changes };
    const search = new URLSearchParams();
    if (next.groupe !== "all") search.set("groupe", next.groupe);
    if (next.q) search.set("q", next.q);
    if (next.tri !== "name") search.set("tri", next.tri);
    if (changes.n) search.set("n", String(changes.n));
    if (next.choix) search.set("choix", "1");
    const text = search.toString();
    return `${page.base}/clientes${text ? `?${text}` : ""}`;
  };
  const moreHref = () => listHref({ n: shown + PAGE_SIZE });
  const href = (next: CustomerSegment) => listHref({ groupe: next });
  // Export du fichier clients (page « Exporter ») : la gérante seulement.

  return (
    // Recherche d'abord (sur téléphone), puis les filtres et la liste : les nombres sont sur les filtres.
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
            {t("title")}
          </h1>
          <p className="mt-1 text-ink-soft">{t("subtitle")}</p>
        </div>
        {/*
          Téléphone : « Nouveau client » sur toute la largeur, les autres actions côte à côte
          en dessous. Ordinateur : les actions à droite, « Nouveau client » en dernier.
        */}
        <div className="grid grid-cols-2 gap-2 lg:flex lg:flex-wrap lg:justify-end">
          <Link
            href={`${page.base}/clientes/nouvelle`}
            className="col-span-2 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-[0.95rem] font-medium text-white shadow-[0_1px_2px_rgba(15,24,48,.08)] transition lg:order-last"
          >
            <DashIcon d={DASH_ICONS.plus} className="h-5 w-5" />
            {t("new")}
          </Link>
          {canEmail && !selecting && (
            <Link href={listHref({ choix: true })} className={SECONDARY_ACTION}>
              <DashIcon d={DASH_ICONS.mail} className="h-5 w-5 shrink-0" />
              {t("select.start")}
            </Link>
          )}
          <Link
            href={`${page.base}/clientes/importer`}
            className={`${SECONDARY_ACTION} ${canEmail && !selecting ? "" : "col-span-2"}`}
          >
            <DashIcon d={DASH_ICONS.upload} className="h-5 w-5 shrink-0" />
            {t("importLink")}
          </Link>
        </div>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Résultats pendant la frappe, sans toucher la loupe. */}
        <LiveSearch defaultValue={q} placeholder={t("search")} buttonLabel={tCommon("search")} />
      </div>

      {/* Groupes en pastilles, puis l'ordre de la liste. */}
      <CustomerListControls
        showLabel={t("show")}
        sortLabel={t("sortLabel")}
        group={segment}
        sort={sort}
        groups={CUSTOMER_SEGMENT_KEYS.filter(
          // Bloqués, souvent absents : proposés seulement s'il y en a.
          (key) => (key !== "blocked" && key !== "absent") || counts[key] > 0 || segment === key,
        ).map((key) => ({
          value: key,
          label: t(`filterPill.${key}`),
          count: counts[key],
          href: href(key),
        }))}
        sorts={CUSTOMER_SORT_KEYS.map((key) => ({
          value: key,
          label: t(`sort.${key}`),
          href: listHref({ tri: key }),
        }))}
      />
      {/* Groupe choisi : ce qu'il contient (groupes calculés automatiquement). */}
      {segment !== "all" && (
        <p className="-mt-2 text-[0.9375rem] text-ink-soft">
          {t(`filterHint.${segment}`, {
            visits: CUSTOMER_SEGMENTS.loyalVisits,
            days: CUSTOMER_SEGMENTS.newDays,
            months: inactiveMonths,
            absences: NO_SHOW_ALERT.count,
            absentMonths: NO_SHOW_ALERT.months,
          })}
          {segment === "inactive" && (
            <>
              {" "}
              <Link href={`${page.base}/plus/fidelite`} className="font-medium text-accent underline">
                {t("winbackLink")}
              </Link>
            </>
          )}
        </p>
      )}

      {selecting && <p className="-mt-2 text-[0.9375rem] text-ink-soft">{t("select.hint")}</p>}

      {list.length === 0 ? (
        <div className={`${panel} space-y-4`}>
          <p className="text-ink-soft">{segment === "all" ? t("empty") : t("emptyFilter")}</p>
          {/* Recherche sans résultat : l'effacer, ou créer la fiche. */}
          {q && (
            <div className="flex flex-wrap gap-2">
              <Link href={listHref({ q: "" })} className={`${ui.secondaryButton} sm:w-auto`}>
                {t("clearSearch")}
              </Link>
              <Link href={`${page.base}/clientes/nouvelle`} className={`${ui.primaryButton} sm:w-auto`}>
                {t("createFromSearch")}
              </Link>
            </div>
          )}
        </div>
      ) : (
        <div className={`${panel} !p-0`}>
          {/* En-têtes du tableau, sur ordinateur seulement. */}
          <div
            aria-hidden="true"
            className="hidden grid-cols-[minmax(0,2.2fr)_0.8fr_0.9fr_1fr_1fr] gap-4 border-b border-hairline px-6 py-3 text-[0.8125rem] font-medium text-ink-soft lg:grid"
          >
            <span>{t("colCustomer")}</span>
            <span>{t("colVisits")}</span>
            <span>{t("spent")}</span>
            <span>{t("colLastVisit")}</span>
            <span>{t("colNextVisit")}</span>
          </div>
          <ul className="divide-y divide-hairline">
            {list.map((customer) => {
              const name = [customer.firstName, customer.lastName].filter(Boolean).join(" ");
              // Une seule étiquette : bloqué d'abord, puis souvent absent, à relancer, fidèle, nouveau.
              const badge = customer.blocked
                ? "blocked"
                : customer.absent
                  ? "absent"
                  : customer.inactive
                    ? "inactive"
                    : customer.loyal
                      ? "loyal"
                      : customer.isNew
                        ? "new"
                        : null;
              const rowClass =
                "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-4 py-3.5 transition-colors hover:bg-mist-50 sm:px-6 lg:grid-cols-[minmax(0,2.2fr)_0.8fr_0.9fr_1fr_1fr] lg:gap-4";
              const content = (
                <>
                  <span className="flex min-w-0 items-center gap-3 max-lg:contents">
                    <span
                      aria-hidden="true"
                      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-navy/[0.06] text-[0.8125rem] font-semibold text-navy"
                    >
                      {initials(name)}
                    </span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="truncate font-medium text-night">
                          {/* Civilité en tête du nom (Mme, M.), si elle est renseignée. */}
                          {customer.civility && (
                            <span className="mr-1 font-normal text-ink-soft">
                              {t(`civility.short.${customer.civility}`)}
                            </span>
                          )}
                          {name}
                        </span>
                        {badge && (
                          <span className={`rounded-full px-2 py-px text-xs font-medium ${BADGES[badge]}`}>
                            {t(`badge.${badge}`)}
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-sm text-ink-soft">
                        {/* E-mail groupé : on montre l'adresse, ou pourquoi elle ne recevra rien. */}
                        {selecting
                          ? customer.reachable
                            ? customer.email
                            : t("select.unreachableShort")
                          : customer.phone
                            ? formatPhone(customer.phone)
                            : customer.email}
                      </span>
                    </span>
                  </span>

                  {/* Téléphone : une ligne de résumé sous le nom. */}
                  <span className="col-start-2 text-sm text-ink-soft lg:hidden">
                    {customer.nextVisit
                      ? t("summaryNext", {
                          visits: t("visitsCount", { count: customer.visits }),
                          date: page.fmt.short(customer.nextVisit),
                        })
                      : customer.lastVisit
                        ? t("summaryLast", {
                            visits: t("visitsCount", { count: customer.visits }),
                            date: page.fmt.short(customer.lastVisit),
                          })
                        : t("summaryNever")}
                  </span>

                  {/* Ordinateur : colonnes. */}
                  <span className="hidden text-night tabular-nums lg:block">{customer.visits}</span>
                  <span className="hidden text-night tabular-nums lg:block">
                    {customer.spentCents > 0 ? (
                      page.fmt.money(customer.spentCents)
                    ) : (
                      <span className="text-ink-soft">{t("noNextVisit")}</span>
                    )}
                  </span>
                  <span className="hidden text-[0.9375rem] text-ink-soft lg:block">
                    {customer.lastVisit ? page.fmt.short(customer.lastVisit) : t("never")}
                  </span>
                  <span className="hidden text-[0.9375rem] lg:block">
                    {customer.nextVisit ? (
                      <span className="font-medium text-night">{page.fmt.short(customer.nextVisit)}</span>
                    ) : (
                      <span className="text-ink-soft">{t("noNextVisit")}</span>
                    )}
                  </span>
                </>
              );
              return (
                <li key={customer.id}>
                  {selecting ? (
                    // Toute la ligne coche la case (pas de lien vers la fiche pendant le choix).
                    <label
                      className={`flex items-center gap-3 pl-4 sm:pl-6 ${customer.reachable ? "cursor-pointer" : "opacity-60"} hover:bg-mist-50`}
                      title={customer.reachable ? undefined : t("select.unreachable")}
                    >
                      <input
                        type="checkbox"
                        form={CUSTOMER_SELECTION_FORM}
                        name="customerIds"
                        value={customer.id}
                        disabled={!customer.reachable}
                        aria-label={t("select.checkbox", { name })}
                        className="size-5 shrink-0 accent-navy"
                      />
                      <span className={`${rowClass} min-w-0 flex-1 !pl-0`}>{content}</span>
                    </label>
                  ) : (
                    <Link href={`${page.base}/clientes/${customer.id}`} className={rowClass}>
                      {content}
                    </Link>
                  )}
                  {!selecting && segment === "inactive" && (customer.phone || customer.email) && (
                    <div className="flex flex-wrap gap-2 px-4 pb-3.5 sm:px-6 lg:pl-[4.75rem]">
                      {customer.phone && (
                        <a
                          href={`sms:${customer.phone}?&body=${encodeURIComponent(winback(customer.firstName).sms)}`}
                          className="inline-flex min-h-10 items-center rounded-full border border-hairline bg-white px-4 text-sm font-medium text-night transition hover:border-accent-line hover:text-accent"
                        >
                          {t("winback.smsButton")}
                        </a>
                      )}
                      {customer.email && (
                        <a
                          href={`mailto:${customer.email}?subject=${encodeURIComponent(winback(customer.firstName).subject)}&body=${encodeURIComponent(winback(customer.firstName).body)}`}
                          className="inline-flex min-h-10 items-center rounded-full border border-hairline bg-white px-4 text-sm font-medium text-night transition hover:border-accent-line hover:text-accent"
                        >
                          {t("winback.emailButton")}
                        </a>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {matching > list.length && (
            <div className="mt-4 space-y-2 text-center">
              <p className="text-sm text-ink-soft">{t("partial", { shown: list.length, total: matching })}</p>
              {shown < MAX_SHOWN ? (
                <Link href={moreHref()} className={`${ui.secondaryButton} sm:w-auto`}>
                  {t("showMore")}
                </Link>
              ) : (
                <p className="text-sm text-ink-soft">{t("refineSearch")}</p>
              )}
            </div>
          )}
        </div>
      )}
      {selecting && (
        <CustomerSelectBar
          tenantId={page.tenantId}
          cancelHref={listHref({ choix: false })}
          max={CAMPAIGN_AUDIENCE.maxSelected}
        />
      )}
    </div>
  );
}
